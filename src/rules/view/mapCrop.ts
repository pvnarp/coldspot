// The crop of a sheet map (spec cold-read-design, Requirement 32, item 3). Pure: no DOM or React.
// The map shows every drawn column and the rows of the used area around the cells the rules use, as the
// mock does (rows 12 to 24 around B19 to B21 and M21, columns A to M). A grid wider than the card scrolls
// sideways in its wrap.

import type { MapSheet } from './mapTiles';

export const CROP_ROW_MARGIN = 4;
/** The rows of the crop of a sheet no rule uses. */
export const CROP_DEFAULT_ROWS = 13;

/** Sheet columns and rows are 1-based, as in `MapSheet.originCol` and `originRow`. */
export interface Crop {
  col: number;
  row: number;
  cols: number;
  rows: number;
}

/**
 * The crop of a cells mode sheet around `anchors` (sheet column and row of each cell a rule uses on
 * it), inside the drawn range. Null for a sheet with nothing drawn or one drawn as blocks.
 */
export function cropSheet(sheet: MapSheet, anchors: readonly { col: number; row: number }[]): Crop | null {
  if (sheet.mode !== 'cells' || sheet.originCol === undefined || sheet.originRow === undefined) return null;
  if (sheet.cols === 0 || sheet.rows === 0) return null;
  const firstCol = sheet.originCol;
  const firstRow = sheet.originRow;
  const lastRow = firstRow + sheet.rows - 1;
  const inside = anchors.filter(
    (a) => a.col >= firstCol && a.col < firstCol + sheet.cols && a.row >= firstRow && a.row <= lastRow,
  );
  if (inside.length === 0) {
    return { col: sheet.originCol, row: firstRow, cols: sheet.cols, rows: Math.min(sheet.rows, CROP_DEFAULT_ROWS) };
  }
  const row0 = Math.max(firstRow, Math.min(...inside.map((a) => a.row)) - CROP_ROW_MARGIN);
  const row1 = Math.min(lastRow, Math.max(...inside.map((a) => a.row)) + CROP_ROW_MARGIN);
  return { col: sheet.originCol, row: row0, cols: sheet.cols, rows: row1 - row0 + 1 };
}
