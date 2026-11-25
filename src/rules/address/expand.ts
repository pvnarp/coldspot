import { formatCellAddress, parseCellAddress } from '../../model/address';

export const MAX_RANGE_CELLS = 1000;

export type ExpandResult =
  | { ok: true; cells: string[] }
  | { ok: false; reason: 'invalid_address' | 'too_many_cells'; count?: number };

export type ExpandListResult =
  | { ok: true; cells: string[] }
  | {
      ok: false;
      reason: 'invalid_address' | 'too_many_cells';
      count?: number;
      // For invalid_address: the item text that failed.
      item?: string;
    };

interface Rect {
  column1: number;
  row1: number;
  column2: number;
  row2: number;
}

// Reads one cell ("B2") or one rectangular range ("B2:C3") without expanding it. Null when the text
// is not one valid address or range, or the range is reversed.
function readRange(range: string): Rect | null {
  const parts = range.split(':');
  if (parts.length !== 1 && parts.length !== 2) return null;
  const first = parseCellAddress(parts[0]);
  if (!first.ok) return null;
  const second = parts.length === 2 ? parseCellAddress(parts[1]) : first;
  if (!second.ok) return null;
  if (first.column > second.column || first.row > second.row) return null;
  return { column1: first.column, row1: first.row, column2: second.column, row2: second.row };
}

const cellCount = (r: Rect): number => (r.column2 - r.column1 + 1) * (r.row2 - r.row1 + 1);

function cellsOf(r: Rect, into: string[]): void {
  for (let row = r.row1; row <= r.row2; row++) {
    for (let column = r.column1; column <= r.column2; column++) into.push(formatCellAddress(column, row));
  }
}

// Expands one cell ("B2") or one rectangular range ("B2:C3") on one sheet into canonical
// addresses, row by row, left to right. The sheet key names the sheet the range belongs to; the
// addresses carry no sheet, so a sheet prefix inside the text is an invalid address. A reversed
// range (first corner below or right of the second) is an invalid address. More than 1,000 cells
// gives too_many_cells with the count.
export function expandRange(sheetKey: string, range: string): ExpandResult {
  void sheetKey;
  const rect = readRange(range);
  if (rect === null) return { ok: false, reason: 'invalid_address' };
  const count = cellCount(rect);
  if (count > MAX_RANGE_CELLS) return { ok: false, reason: 'too_many_cells', count };
  const cells: string[] = [];
  cellsOf(rect, cells);
  return { ok: true, cells };
}

// Expands a list of cells and ranges in the given order. The first item that is not a valid
// address or range is named. The 1,000 cell limit applies to the whole list: every item is
// counted first, the count reported is the total of all items, and no address is built unless the
// total fits (PR #43 review round 1, blocking 1).
export function expandList(sheetKey: string, items: readonly string[]): ExpandListResult {
  void sheetKey;
  const rects: Rect[] = [];
  let total = 0;
  for (const item of items) {
    const rect = readRange(item);
    if (rect === null) return { ok: false, reason: 'invalid_address', item };
    rects.push(rect);
    total += cellCount(rect);
  }
  if (total > MAX_RANGE_CELLS) return { ok: false, reason: 'too_many_cells', count: total };
  const cells: string[] = [];
  for (const rect of rects) cellsOf(rect, cells);
  return { ok: true, cells };
}
