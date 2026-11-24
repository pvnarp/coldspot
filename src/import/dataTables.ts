import { formatCellAddress, parseCellAddress } from '../model/address';
import { readAttributes, sheetParts, type ReadText } from './packageXml';
import { CELL_ELEMENT, FORMULA_ELEMENT } from './sharedFormulas';
import type { SheetJsWorkbook } from './toModel';

// An Excel What-If data table is stored as `<f t="dataTable" ref=".." dt2D=".." dtr=".." r1=".."
// r2=".." del1=".." del2=".."/>` on the first cell of its range, with an empty formula body and a
// plain cached value on every cell of the range. SheetJS 0.20.3 drops those attributes and gives
// no formula, so each cell would load as a constant. This module reads the attributes from the
// worksheet XML and gives every cell of the range the text Excel shows, `TABLE(row input, column
// input)`, so the cell is a formula cell that the engine marks as using an unsupported function.
//
// Limits: a data table with no input cell, an unreadable `ref`, or a range of more than
// MAX_TABLE_CELLS cells cannot be placed, and gives undefined. The cached values are not used.

const MAX_TABLE_CELLS = 100000;
const DELETED_INPUT = '#REF!';

interface DataTable {
  readonly column1: number;
  readonly row1: number;
  readonly column2: number;
  readonly row2: number;
  readonly formula: string;
}

function isTrue(value: string | undefined): boolean {
  return value === '1' || value === 'true';
}

// The text of the first or second input: the cell reference, or #REF! when Excel marked it deleted.
function inputText(reference: string | undefined, deleted: boolean): string | undefined {
  if (deleted) return DELETED_INPUT;
  return reference === undefined || reference === '' ? undefined : reference;
}

function tableText(attributes: ReadonlyMap<string, string>): string | undefined {
  const first = inputText(attributes.get('r1'), isTrue(attributes.get('del1')));
  if (isTrue(attributes.get('dt2D'))) {
    const second = inputText(attributes.get('r2'), isTrue(attributes.get('del2')));
    return first === undefined || second === undefined ? undefined : `TABLE(${first},${second})`;
  }
  if (first === undefined) return undefined;
  return isTrue(attributes.get('dtr')) ? `TABLE(${first},)` : `TABLE(,${first})`;
}

function readRange(ref: string | undefined, address: string): Omit<DataTable, 'formula'> | undefined {
  const [first, second, ...rest] = (ref ?? address).replace(/\$/g, '').split(':');
  if (rest.length > 0) return undefined;
  const a = parseCellAddress(first);
  const b = parseCellAddress(second ?? first);
  if (!a.ok || !b.ok) return undefined;
  return {
    column1: Math.min(a.column, b.column),
    row1: Math.min(a.row, b.row),
    column2: Math.max(a.column, b.column),
    row2: Math.max(a.row, b.row),
  };
}

// The data tables of one worksheet part, or undefined when one cannot be placed.
function readTables(xml: string): DataTable[] | undefined {
  const tables: DataTable[] = [];
  for (const cell of xml.matchAll(CELL_ELEMENT)) {
    const body = cell[2];
    if (body === undefined) continue;
    const formula = FORMULA_ELEMENT.exec(body);
    if (formula === null) continue;
    const attributes = readAttributes(formula[1] ?? '');
    if (attributes.get('t') !== 'dataTable') continue;
    const address = readAttributes(cell[1] ?? '').get('r');
    const text = tableText(attributes);
    const range = address === undefined ? undefined : readRange(attributes.get('ref'), address);
    if (text === undefined || range === undefined) return undefined;
    const size = (range.column2 - range.column1 + 1) * (range.row2 - range.row1 + 1);
    if (size > MAX_TABLE_CELLS) return undefined;
    tables.push({ ...range, formula: text });
  }
  return tables;
}

// A workbook whose data table cells carry the TABLE formula text. Returns undefined when a data
// table cannot be placed.
export function restoreDataTables(
  workbook: SheetJsWorkbook,
  names: readonly string[],
  readText: ReadText,
): SheetJsWorkbook | undefined {
  const partOf = new Map(sheetParts(readText).map((entry) => [entry.name, entry.part]));
  const sheets: Record<string, Readonly<Record<string, unknown>> | undefined> = { ...workbook.Sheets };
  let placed = true;
  workbook.SheetNames.forEach((sheetName, index) => {
    const sheet = workbook.Sheets[sheetName];
    const part = partOf.get(sheetName) ?? `xl/worksheets/sheet${String(index + 1)}.xml`;
    if (sheet === undefined || !names.includes(part)) return;
    const xml = readText(part);
    if (xml === undefined || !xml.includes('dataTable')) return;
    const tables = readTables(xml);
    if (tables === undefined) {
      placed = false;
      return;
    }
    if (tables.length === 0) return;
    const fixed: Record<string, unknown> = { ...sheet };
    for (const table of tables) {
      for (let row = table.row1; row <= table.row2; row += 1) {
        for (let column = table.column1; column <= table.column2; column += 1) {
          const address = formatCellAddress(column, row);
          const existing = fixed[address];
          const base = typeof existing === 'object' && existing !== null ? (existing as Record<string, unknown>) : { t: 'z' };
          fixed[address] = { ...base, f: table.formula };
        }
      }
    }
    sheets[sheetName] = fixed;
  });
  if (!placed) return undefined;
  return { ...workbook, Sheets: sheets };
}
