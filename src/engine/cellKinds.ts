import { parseCellAddress } from '../model/address';
import type { SheetModel } from '../model/workbook';
import { coverIndex } from '../import/arrayCover';
import type { CoverBox } from '../import/arrayCover';

// What the model holds at an address when the workbook is loaded (design, "load steps", step 5).
export type CellKind = 'constant' | 'formula';

// The kinds of one sheet. `cells` holds only the cells the model lists. An array formula range is
// kept as one box, so the metadata grows with the number of ranges and not with the number of
// cells they cover. Read it with `cellKindAt`.
export interface SheetCellKinds {
  readonly cells: ReadonlyMap<string, CellKind>;
  readonly arrays: readonly CoverBox[];
}

// An array range is one cell (`F1`) or two corners (`F1:F2`), the grammar the importer accepts.
// Anything else, such as `A1:B2:C3`, is not a range and gives null. The planner and the kinds
// builder both read the range through this function, so they agree. (PR #28 review round 5,
// should fix.)
export function readArrayRange(range: string): CoverBox | null {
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

export function buildSheetCellKinds(sheet: SheetModel): SheetCellKinds {
  const cells = new Map<string, CellKind>();
  const arrays: CoverBox[] = [];
  for (const cell of sheet.cells) {
    if (!parseCellAddress(cell.address).ok) continue;
    cells.set(cell.address, cell.kind);
    if (cell.kind !== 'formula' || cell.arrayRange === undefined) continue;
    const box = readArrayRange(cell.arrayRange);
    if (box !== null) arrays.push(box);
  }
  return { cells, arrays };
}

const coverCache = new WeakMap<SheetCellKinds, (column: number, row: number) => boolean>();

// True when the address lies in an array range that the model annotates.
export function inAnnotatedArray(kinds: SheetCellKinds, address: string): boolean {
  const at = parseCellAddress(address);
  if (!at.ok || kinds.arrays.length === 0) return false;
  let covered = coverCache.get(kinds);
  if (covered === undefined) {
    covered = coverIndex(kinds.arrays);
    coverCache.set(kinds, covered);
  }
  return covered(at.column, at.row);
}

// The kind the model gives an address, or undefined when the model does not list it. This is the
// model part only: a cell that the engine reports as part of an array but the model does not list
// is answered by `LoadedWorkbook.cellKind`, which asks the engine. Every cell of an annotated
// array range is a formula.
export function cellKindAt(kinds: SheetCellKinds, address: string): CellKind | undefined {
  const at = parseCellAddress(address);
  if (!at.ok) return undefined;
  if (inAnnotatedArray(kinds, address)) return 'formula';
  return kinds.cells.get(at.canonical);
}
