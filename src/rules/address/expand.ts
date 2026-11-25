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

// Expands one cell ("B2") or one rectangular range ("B2:C3") on one sheet into canonical
// addresses, row by row, left to right. The sheet key names the sheet the range belongs to; the
// addresses carry no sheet, so a sheet prefix inside the text is an invalid address. A reversed
// range (first corner below or right of the second) is an invalid address. More than 1,000 cells
// gives too_many_cells with the count.
export function expandRange(sheetKey: string, range: string): ExpandResult {
  void sheetKey;
  const parts = range.split(':');
  if (parts.length !== 1 && parts.length !== 2) return { ok: false, reason: 'invalid_address' };
  const first = parseCellAddress(parts[0]);
  if (!first.ok) return { ok: false, reason: 'invalid_address' };
  const second = parts.length === 2 ? parseCellAddress(parts[1]) : first;
  if (!second.ok) return { ok: false, reason: 'invalid_address' };
  if (first.column > second.column || first.row > second.row) {
    return { ok: false, reason: 'invalid_address' };
  }
  const count = (second.column - first.column + 1) * (second.row - first.row + 1);
  if (count > MAX_RANGE_CELLS) return { ok: false, reason: 'too_many_cells', count };
  const cells: string[] = [];
  for (let row = first.row; row <= second.row; row++) {
    for (let column = first.column; column <= second.column; column++) {
      cells.push(formatCellAddress(column, row));
    }
  }
  return { ok: true, cells };
}

// Expands a list of cells and ranges in the given order. The first item that is not a valid
// address or range stops the expansion and is named. The 1,000 cell limit applies to the whole
// list, and the count reported is the total.
export function expandList(sheetKey: string, items: readonly string[]): ExpandListResult {
  const cells: string[] = [];
  let total = 0;
  for (const item of items) {
    const expanded = expandRange(sheetKey, item);
    if (!expanded.ok) {
      if (expanded.reason === 'invalid_address') {
        return { ok: false, reason: 'invalid_address', item };
      }
      total += expanded.count ?? 0;
      return { ok: false, reason: 'too_many_cells', count: total + cells.length };
    }
    cells.push(...expanded.cells);
  }
  if (cells.length > MAX_RANGE_CELLS) {
    return { ok: false, reason: 'too_many_cells', count: cells.length };
  }
  return { ok: true, cells };
}
