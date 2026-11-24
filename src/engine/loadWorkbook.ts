import { parseCellAddress } from '../model/address';
import { nameConflictFinding } from '../model/findings';
import type { Finding } from '../model/findings';
import type { CellModel, ConstantValue, SheetModel, WorkbookModel } from '../model/workbook';
import { buildEngineConfig } from './config';
import { toEngineFormula } from './formula/normalize';
import type { NameDefinition } from './formula/names';
import { buildEngine } from './hyperformulaAdapter';
import type {
  EngineContent,
  EngineInstance,
  EngineNamedExpression,
  EngineSheets,
} from './hyperformulaAdapter';

// What the model holds at an address when the workbook is loaded (design, "load steps", step 5).
export type CellKind = 'constant' | 'formula';

export interface LoadedWorkbook {
  engine: EngineInstance;
  // Lower-cased sheet name (the engine's own comparison) to the model's sheet name.
  sheetKeys: Map<string, string>;
  // Per model sheet name, canonical address to kind. Every cell of an array range is a formula.
  cellKinds: Map<string, Map<string, CellKind>>;
  // Every workbook name that was not skipped, with the result of loading it.
  names: NameDefinition[];
  // One nameConflict Finding per skipped TRUE or FALSE definition. No analysis happens here.
  findings: Finding[];
}

// Typed errors that HyperFormula 3.5.0 does not have load as their own text (task 15.3).
const ERRORS_LOADED_AS_TEXT: ReadonlySet<string> = new Set(['#NULL!', '#GETTING_DATA']);

export function constantContent(value: ConstantValue): EngineContent {
  switch (value.type) {
    case 'number':
    case 'boolean':
      return value.value;
    case 'text':
      return "'" + value.value;
    case 'error':
      return ERRORS_LOADED_AS_TEXT.has(value.code) ? "'" + value.code : value.code;
  }
}

function cellContent(cell: CellModel): EngineContent {
  if (cell.kind === 'constant') return constantContent(cell.value);
  return '=' + toEngineFormula(cell.formula);
}

function position(text: string): { column: number; row: number } | null {
  const parsed = parseCellAddress(text);
  return parsed.ok ? { column: parsed.column, row: parsed.row } : null;
}

// The sheet as rows of contents. Rows with no cell are empty arrays and gaps are null.
function sheetRows(sheet: SheetModel): EngineContent[][] {
  const rows: EngineContent[][] = [];
  for (const cell of sheet.cells) {
    const at = position(cell.address);
    if (at === null) continue;
    while (rows.length < at.row) rows.push([]);
    const row = rows[at.row - 1];
    if (row === undefined) continue;
    while (row.length < at.column - 1) row.push(null);
    row[at.column - 1] = cellContent(cell);
  }
  return rows;
}

function kindsOf(sheet: SheetModel): Map<string, CellKind> {
  const kinds = new Map<string, CellKind>();
  for (const cell of sheet.cells) {
    const at = position(cell.address);
    if (at === null) continue;
    kinds.set(cell.address, cell.kind);
    if (cell.kind !== 'formula' || cell.arrayRange === undefined) continue;
    const [first, second] = cell.arrayRange.split(':');
    const a = position(first ?? '');
    const b = position(second ?? first ?? '');
    if (a === null || b === null) continue;
    for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row += 1) {
      for (let col = Math.min(a.column, b.column); col <= Math.max(a.column, b.column); col += 1) {
        kinds.set(formatAddress(col, row), 'formula');
      }
    }
  }
  return kinds;
}

function columnLetters(column: number): string {
  let rest = column;
  let letters = '';
  while (rest > 0) {
    const digit = (rest - 1) % 26;
    letters = String.fromCharCode(65 + digit) + letters;
    rest = (rest - 1 - digit) / 26;
  }
  return letters;
}

function formatAddress(column: number, row: number): string {
  return columnLetters(column) + String(row);
}

function booleanName(name: string): 'TRUE' | 'FALSE' | null {
  const lower = name.toLowerCase();
  if (lower === 'true') return 'TRUE';
  return lower === 'false' ? 'FALSE' : null;
}

// Adds one workbook name after the build. The name is loaded when the engine accepts it and the
// stored definition does not read back as an error (9.10). The value of the name is not tested.
function addWorkbookName(
  engine: EngineInstance,
  sheetKeys: Map<string, string>,
  name: { name: string; scope: string | null; reference: string },
): NameDefinition {
  const definition = (usable: boolean): NameDefinition => ({
    name: name.name,
    scope: name.scope,
    text: name.reference,
    usable,
  });
  let scopeId: number | undefined;
  if (name.scope !== null) {
    const sheet = sheetKeys.get(name.scope.toLowerCase());
    scopeId = sheet === undefined ? undefined : engine.sheetId(sheet);
    if (scopeId === undefined) return definition(false);
  }
  try {
    engine.addNamedExpression(name.name, '=' + toEngineFormula(name.reference), scopeId);
    const stored = engine.namedExpressionFormula(name.name, scopeId);
    return definition(stored !== undefined && stored !== '=#ERROR!');
  } catch {
    return definition(false);
  }
}

// Builds a candidate engine from the sheets of `model` (the caller passes only the sheets that
// `planLoad` found loadable). Only TRUE and FALSE are passed at build time. A workbook
// definition of either, in any letter case and scope, is skipped and reported, so the built-in
// meaning applies to every dependent cell by construction (design, Decision 6, 6.3).
export function loadWorkbook(model: WorkbookModel): LoadedWorkbook {
  const sheets: EngineSheets = {};
  const sheetKeys = new Map<string, string>();
  const cellKinds = new Map<string, Map<string, CellKind>>();
  for (const sheet of model.sheets) {
    sheets[sheet.name] = sheetRows(sheet);
    sheetKeys.set(sheet.name.toLowerCase(), sheet.name);
    cellKinds.set(sheet.name, kindsOf(sheet));
  }
  const builtIn: EngineNamedExpression[] = [
    { name: 'TRUE', expression: '=TRUE()' },
    { name: 'FALSE', expression: '=FALSE()' },
  ];
  const engine = buildEngine(sheets, buildEngineConfig(model.date1904), builtIn);

  const findings: Finding[] = [];
  const names: NameDefinition[] = [];
  for (const name of model.names) {
    const conflict = booleanName(name.name);
    if (conflict !== null) {
      findings.push(nameConflictFinding(conflict, name.scope));
      continue;
    }
    names.push(addWorkbookName(engine, sheetKeys, name));
  }
  return { engine, sheetKeys, cellKinds, names, findings };
}
