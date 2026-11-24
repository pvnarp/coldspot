export const MAX_COLUMN = 16384; // XFD
export const MAX_ROW = 1048576;

export type ParsedAddress =
  | { ok: true; column: number; row: number; canonical: string }
  | { ok: false };

// One cell in A1 form: optional "$" before the column and before the row, one to three ASCII
// letters, and a row with no leading zero. The text is matched exactly and is never trimmed.
const ADDRESS_PATTERN = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/;

// Column letters (upper case) for a column number from 1 to MAX_COLUMN. A number outside that
// range, or one that is not an integer, gives an empty string.
export function formatColumn(column: number): string {
  if (!Number.isInteger(column) || column < 1 || column > MAX_COLUMN) return '';
  let rest = column;
  let letters = '';
  while (rest > 0) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
    rest = Math.floor((rest - 1) / 26);
  }
  return letters;
}

// Canonical text of a cell: upper case column letters then the row, with no dollar signs.
// Returns an empty string when the column or row is outside the limits.
export function formatCellAddress(column: number, row: number): string {
  if (!Number.isInteger(row) || row < 1 || row > MAX_ROW) return '';
  const letters = formatColumn(column);
  return letters === '' ? '' : `${letters}${row}`;
}

export function parseCellAddress(text: unknown): ParsedAddress {
  if (typeof text !== 'string') return { ok: false };
  const match = ADDRESS_PATTERN.exec(text);
  if (match === null) return { ok: false };
  const letters = (match[1] ?? '').toUpperCase();
  let column = 0;
  for (const letter of letters) {
    column = column * 26 + (letter.charCodeAt(0) - 64);
  }
  const row = Number(match[2]);
  if (column < 1 || column > MAX_COLUMN || row < 1 || row > MAX_ROW) return { ok: false };
  return { ok: true, column, row, canonical: `${letters}${row}` };
}
