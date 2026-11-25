import { parseCellAddress } from '../model/address';
import { nameConflictFinding } from '../model/findings';
import type { Finding } from '../model/findings';
import type { CellModel, ConstantValue, SheetModel, WorkbookModel } from '../model/workbook';
import { buildSheetCellKinds, cellKindAt, inAnnotatedArray } from './cellKinds';
import type { CellKind, SheetCellKinds } from './cellKinds';
import { buildEngineConfig } from './config';
import { hasOffsetCall } from './formula/calls';
import { namesUsedBy } from './formula/names';
import type { NameDefinition } from './formula/names';
import { toEngineFormula } from './formula/normalize';
import { tokenizeFormula } from './formula/tokenize';
import { buildEngine, EngineNameRefusedError } from './hyperformulaAdapter';
import type {
  EngineContent,
  EngineInstance,
  EngineNamedExpression,
  EngineSheets,
} from './hyperformulaAdapter';

export type { CellKind, SheetCellKinds } from './cellKinds';

// How the candidate engine is built. Tests pass a wrapper to observe or break the engine.
export type EngineBuilder = typeof buildEngine;

export interface LoadedWorkbook {
  engine: EngineInstance;
  // Lower-cased sheet name (the engine's own comparison) to the model's sheet name.
  sheetKeys: Map<string, string>;
  // Per model sheet name, the model's kind at each address, as the model lists it. It is the model
  // part only. Tasks 16 and 17 read `cellKind` and `holdsArrayFormula` below, which add the cells
  // that only the live engine knows are part of a spill.
  cellKinds: Map<string, SheetCellKinds>;
  // The kind at an address, or undefined for an empty cell. The model's kind comes first (a listed
  // cell, or a cell of an annotated array range). A cell the model does not list is a formula
  // only when the live engine reports it as part of an array (`isCellPartOfArray`), so the answer
  // follows a spill that a scenario makes larger or smaller and is right for a blocked spill
  // (an explicit constant stays a constant). The sheet is matched by lower-cased name.
  cellKind(sheet: string, address: string): CellKind | undefined;
  // True when the cell is a formula cell that holds an array formula (9.8): it lies in an
  // annotated array range, or the live engine reports it as part of an array.
  holdsArrayFormula(sheet: string, address: string): boolean;
  // Per model sheet name, canonical address to the exact content that load handed to the engine
  // for each constant cell (a number or boolean as it is, a typed error as its code, text as an
  // apostrophe and the text, an empty text as an apostrophe alone). Formula cells are not listed.
  loadContent: Map<string, Map<string, EngineContent>>;
  // Every workbook name that was not skipped, with the result of loading it.
  names: NameDefinition[];
  // One nameConflict Finding per skipped TRUE or FALSE definition. No analysis happens here.
  findings: Finding[];
}

// A typed error loads as its code. HyperFormula 3.5.0 has no #NULL! or #GETTING_DATA, so it reads
// those two as text; the content stays the raw code, distinct from text with the same spelling,
// which loads with an apostrophe (task 15.3, hyperformulaFacts.test.ts).
export function constantContent(value: ConstantValue): EngineContent {
  switch (value.type) {
    case 'number':
    case 'boolean':
      return value.value;
    case 'text':
      return "'" + value.value;
    case 'error':
      return value.code;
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
// Owner decision "Sheet-scoped names with OFFSET" (2026-11-25, design `load` step 3): HyperFormula
// 3.5.0 throws "There is no AST with such key in the cache" while it adds a sheet-scoped name
// that a built formula with an OFFSET call uses. Such a formula cell is built empty and written
// after the names (step 5). The rule is wider than the throw: a scoped name on any sheet counts.
function isDeferred(cell: CellModel, scopedNames: ReadonlySet<string>): boolean {
  if (cell.kind !== 'formula' || scopedNames.size === 0) return false;
  if (!hasOffsetCall(tokenizeFormula(cell.formula))) return false;
  return namesUsedBy(cell.formula).some((use) => scopedNames.has(use.name.toLowerCase()));
}

function sheetRows(sheet: SheetModel, deferred: (cell: CellModel) => boolean): EngineContent[][] {
  const rows: EngineContent[][] = [];
  for (const cell of sheet.cells) {
    const at = position(cell.address);
    if (at === null) continue;
    if (deferred(cell)) continue;
    while (rows.length < at.row) rows.push([]);
    const row = rows[at.row - 1];
    if (row === undefined) continue;
    while (row.length < at.column - 1) row.push(null);
    row[at.column - 1] = cellContent(cell);
  }
  return rows;
}

function constantContents(sheet: SheetModel): Map<string, EngineContent> {
  const contents = new Map<string, EngineContent>();
  for (const cell of sheet.cells) {
    if (cell.kind === 'constant' && position(cell.address) !== null) {
      contents.set(cell.address, constantContent(cell.value));
    }
  }
  return contents;
}

function booleanName(name: string): 'TRUE' | 'FALSE' | null {
  const lower = name.toLowerCase();
  if (lower === 'true') return 'TRUE';
  return lower === 'false' ? 'FALSE' : null;
}

// Adds one workbook name after the build. The name is loaded when the engine accepts it and the
// stored definition does not read back as an error (9.10). The value of the name is not tested.
// Only a known refusal of the engine (a taken or invalid name, a relative address) makes the name
// unusable. Any other throw, from the add or from reading the definition back, destroys the
// candidate in the caller and propagates: HyperFormula registers a name before it recalculates
// the cells that depend on it, so such a throw can leave the name installed.
function addWorkbookName(
  engine: EngineInstance,
  sheetKeys: Map<string, string>,
  sheetIds: Map<string, number>,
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
    scopeId = sheet === undefined ? undefined : sheetIds.get(sheet);
    if (scopeId === undefined) return definition(false);
  }
  const expression = '=' + toEngineFormula(name.reference);
  try {
    engine.addNamedExpression(name.name, expression, scopeId);
  } catch (error) {
    if (error instanceof EngineNameRefusedError) return definition(false);
    throw error;
  }
  const stored = engine.namedExpressionFormula(name.name, scopeId);
  return definition(stored !== undefined && stored !== '=#ERROR!');
}

// HyperFormula 3.5.0 builds an array (spill) formula before the names are added, so a multi-row
// result keeps the dependencies and the value it had without them (a sheet-local name was read
// as the workbook name, and a change to the cell the local name points at is not followed). After
// every name is added, each formula cell that the engine reports as part of an array is written
// back with the content it was loaded with, so the engine rebuilds the dependencies. That covers a
// formula stored without array-range metadata that still spills, and leaves scalar formulas,
// constants and the model alone. (PR #28 review round 2, blocking 2, and round 3, blocking 1,
// owner decision 2026-11-24.)
function resetArrayFormulas(engine: EngineInstance, model: WorkbookModel, sheetIds: Map<string, number>): void {
  const writes: { address: { sheet: number; row: number; col: number }; content: EngineContent }[] = [];
  for (const sheet of model.sheets) {
    const id = sheetIds.get(sheet.name);
    if (id === undefined) continue;
    for (const cell of sheet.cells) {
      if (cell.kind !== 'formula') continue;
      const at = position(cell.address);
      if (at === null) continue;
      const address = { sheet: id, row: at.row - 1, col: at.column - 1 };
      // The engine decides for every formula, annotated or not: a scalar formula stored with a
      // one-cell array range is not written either. (PR #28 review round 4, blocking 2.)
      if (!engine.isArrayCell(address)) continue;
      writes.push({ address, content: cellContent(cell) });
    }
  }
  if (writes.length > 0) engine.setCells(writes);
}

function writeDeferredCells(
  engine: EngineInstance,
  deferred: readonly { sheet: string; cell: CellModel }[],
  sheetIds: Map<string, number>,
): void {
  const writes: { address: { sheet: number; row: number; col: number }; content: EngineContent }[] = [];
  for (const { sheet, cell } of deferred) {
    const id = sheetIds.get(sheet);
    const at = position(cell.address);
    if (id === undefined || at === null) continue;
    writes.push({ address: { sheet: id, row: at.row - 1, col: at.column - 1 }, content: cellContent(cell) });
  }
  if (writes.length > 0) engine.setCells(writes);
}

// Builds a candidate engine from the sheets of `model` (the caller passes only the sheets that
// `planLoad` found loadable). Only TRUE and FALSE are passed at build time, as the boolean values
// true and false. A workbook definition of either, in any letter case and scope, is skipped and
// reported, so the built-in meaning applies to every dependent cell by construction (design,
// Decision 6, 6.3). A throw after the build destroys the candidate and propagates.
export function loadWorkbook(model: WorkbookModel, build: EngineBuilder = buildEngine): LoadedWorkbook {
  // No prototype, so a sheet named `__proto__` is an ordinary key.
  const sheets: EngineSheets = Object.create(null) as EngineSheets;
  const sheetKeys = new Map<string, string>();
  const cellKinds = new Map<string, SheetCellKinds>();
  const loadContent = new Map<string, Map<string, EngineContent>>();
  const scopedNames = new Set(model.names.filter((n) => n.scope !== null).map((n) => n.name.toLowerCase()));
  const deferredCells: { sheet: string; cell: CellModel }[] = [];
  for (const sheet of model.sheets) {
    sheets[sheet.name] = sheetRows(sheet, (cell) => {
      if (!isDeferred(cell, scopedNames)) return false;
      deferredCells.push({ sheet: sheet.name, cell });
      return true;
    });
    sheetKeys.set(sheet.name.toLowerCase(), sheet.name);
    cellKinds.set(sheet.name, buildSheetCellKinds(sheet));
    loadContent.set(sheet.name, constantContents(sheet));
  }
  // The engine numbers sheets in the key order of the object it is given, which puts integer-like
  // names first, so ids come from the object and not from the model order.
  const sheetIds = new Map<string, number>();
  Object.keys(sheets).forEach((sheetName, id) => {
    sheetIds.set(sheetName, id);
  });
  const builtIn: EngineNamedExpression[] = [
    { name: 'TRUE', expression: true },
    { name: 'FALSE', expression: false },
  ];
  const engine = build(sheets, buildEngineConfig(model.date1904), builtIn);

  const findings: Finding[] = [];
  const names: NameDefinition[] = [];
  try {
    for (const name of model.names) {
      const conflict = booleanName(name.name);
      if (conflict !== null) {
        findings.push(nameConflictFinding(conflict, name.scope));
        continue;
      }
      names.push(addWorkbookName(engine, sheetKeys, sheetIds, name));
    }
    // Step 5: the deferred cells of step 3 in one batch, after every name (also when a scoped name
    // was refused or skipped), then the array re-set.
    writeDeferredCells(engine, deferredCells, sheetIds);
    if (names.length > 0) resetArrayFormulas(engine, model, sheetIds);
  } catch (error) {
    // The failure is what the host reports (load step 7), so a destroy that also throws does not
    // replace it (PR #31 review round 3, should fix 2).
    try {
      engine.destroy();
    } catch {
      // Ignored: the original failure is rethrown below.
    }
    throw error;
  }
  const sheetNameOf = (sheet: string): string | undefined => sheetKeys.get(sheet.toLowerCase());
  // The engine's answer for a cell the model does not list. An address that is not a cell, or a
  // sheet that is not loaded, is not an array cell.
  const engineSaysArray = (sheet: string, address: string): boolean => {
    const name = sheetNameOf(sheet);
    const id = name === undefined ? undefined : sheetIds.get(name);
    const at = position(address);
    if (id === undefined || at === null) return false;
    return engine.isArrayCell({ sheet: id, row: at.row - 1, col: at.column - 1 });
  };
  const cellKind = (sheet: string, address: string): CellKind | undefined => {
    const name = sheetNameOf(sheet);
    const kinds = name === undefined ? undefined : cellKinds.get(name);
    if (kinds === undefined) return undefined;
    const modelKind = cellKindAt(kinds, address);
    if (modelKind !== undefined) return modelKind;
    return engineSaysArray(sheet, address) ? 'formula' : undefined;
  };
  const holdsArrayFormula = (sheet: string, address: string): boolean => {
    if (cellKind(sheet, address) !== 'formula') return false;
    const name = sheetNameOf(sheet);
    const kinds = name === undefined ? undefined : cellKinds.get(name);
    if (kinds !== undefined && inAnnotatedArray(kinds, address)) return true;
    return engineSaysArray(sheet, address);
  };
  return { engine, sheetKeys, cellKinds, loadContent, names, findings, cellKind, holdsArrayFormula };
}
