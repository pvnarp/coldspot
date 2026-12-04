// The label a sheet itself holds for a cell (spec cold-read-design, Requirement 34, criterion 1):
// the nearest text cell above it in its column, else the nearest text cell to its left in its row.
// A text longer than 40 characters is a note, not a label, and is skipped. Null when the sheet
// holds none. It reads the workbook model only. Pure: no DOM or React.

import { formatCellAddress, parseCellAddress } from '../../model/address';
import type { WorkbookModel } from '../../model/workbook';
import { sheetKey } from '../cellIndex';

const MAX_LABEL = 40;

function usableText(value: string): string | null {
  const text = value.trim().replace(/[:.]+$/, '');
  return text === '' || text.length > MAX_LABEL ? null : text;
}

export function sheetLabel(model: WorkbookModel, sheet: string, address: string): string | null {
  const parsed = parseCellAddress(address);
  if (!parsed.ok) return null;
  const found = model.sheets.find((s) => sheetKey(s.name) === sheetKey(sheet));
  if (found === undefined) return null;
  const texts = new Map<string, string>();
  for (const cell of found.cells) {
    if (cell.kind === 'constant' && cell.value.type === 'text') texts.set(cell.address, cell.value.value);
  }
  for (let row = parsed.row - 1; row >= 1; row -= 1) {
    const text = texts.get(formatCellAddress(parsed.column, row));
    if (text !== undefined) return usableText(text);
  }
  for (let column = parsed.column - 1; column >= 1; column -= 1) {
    const text = texts.get(formatCellAddress(column, parsed.row));
    if (text !== undefined) return usableText(text);
  }
  return null;
}
