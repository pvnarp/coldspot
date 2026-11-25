import { parseCellAddress } from '../model/address';
import type { ConstantValue, WorkbookModel } from '../model/workbook';

export type CellEntry =
  | { kind: 'constant'; value: ConstantValue }
  | { kind: 'formula' }
  | { kind: 'empty' };

export interface CellIndex {
  // Model sheet names, in model order.
  readonly sheetNames: readonly string[];
  // The model name for a sheet key, or undefined when the sheet is unknown.
  sheetNameOf(key: string): string | undefined;
  // What the model holds at a canonical address. Undefined only for an unknown sheet. A cell
  // inside an array formula range is a formula, and a cell the model does not list is empty.
  entryAt(key: string, canonical: string): CellEntry | undefined;
}

// The sheet comparison key. It is the lower-cased name, the comparison the engine uses.
export function sheetKey(name: string): string {
  return name.toLowerCase();
}

// An array formula's range, corners in either order (design Decision R2).
interface ArrayRect {
  column1: number;
  row1: number;
  column2: number;
  row2: number;
}

interface SheetIndex {
  name: string;
  entries: Map<string, CellEntry>;
  arrays: ArrayRect[];
}

// Reads an arrayRange the way spec 1 does: one address or two joined by a colon, in either corner
// order. Null for text it cannot read, which then marks no extra cell.
function readArrayRange(range: string): ArrayRect | null {
  const parts = range.split(':');
  if (parts.length > 2) return null;
  const a = parseCellAddress(parts[0] ?? '');
  const b = parseCellAddress(parts[1] ?? parts[0] ?? '');
  if (!a.ok || !b.ok) return null;
  return {
    column1: Math.min(a.column, b.column),
    row1: Math.min(a.row, b.row),
    column2: Math.max(a.column, b.column),
    row2: Math.max(a.row, b.row),
  };
}

// Builds a read-only index of the cells of a workbook model, from the model's cells and array
// ranges only (Decision R2; src/rules does not import the engine, PR #43 review round 1, blocking
// 2). The model is not changed. When two sheet names collide under lower-casing, the later sheet
// answers for the key.
export function buildCellIndex(model: WorkbookModel): CellIndex {
  const sheets = new Map<string, SheetIndex>();
  for (const sheet of model.sheets) {
    const entries = new Map<string, CellEntry>();
    const arrays: ArrayRect[] = [];
    for (const cell of sheet.cells) {
      const parsed = parseCellAddress(cell.address);
      if (!parsed.ok) continue;
      if (cell.kind === 'constant') {
        entries.set(parsed.canonical, { kind: 'constant', value: cell.value });
        continue;
      }
      entries.set(parsed.canonical, { kind: 'formula' });
      if (cell.arrayRange === undefined) continue;
      const rect = readArrayRange(cell.arrayRange);
      if (rect !== null) arrays.push(rect);
    }
    sheets.set(sheetKey(sheet.name), { name: sheet.name, entries, arrays });
  }
  const sheetNames = model.sheets.map((sheet) => sheet.name);
  return {
    sheetNames,
    sheetNameOf(key: string): string | undefined {
      return sheets.get(key)?.name;
    },
    entryAt(key: string, canonical: string): CellEntry | undefined {
      const sheet = sheets.get(key);
      if (sheet === undefined) return undefined;
      const parsed = parseCellAddress(canonical);
      if (!parsed.ok) return { kind: 'empty' };
      const inArray = sheet.arrays.some(
        (r) => parsed.column >= r.column1 && parsed.column <= r.column2 && parsed.row >= r.row1 && parsed.row <= r.row2,
      );
      if (inArray) return { kind: 'formula' };
      return sheet.entries.get(parsed.canonical) ?? { kind: 'empty' };
    },
  };
}
