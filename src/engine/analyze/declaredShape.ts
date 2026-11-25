import { MAX_COLUMN, MAX_ROW, parseCellAddress } from '../../model/address';
import type { DeclaredShape } from '../lookup/vector';

// The size of a range argument as it is written, when the whole argument is one plain reference:
// `A1:C3`, `A:C` (whole columns), `2:5` (whole rows) or one cell, with an optional sheet prefix.
// Anything else (a name, a call, an operator) gives undefined, and the caller falls back to the
// size of the matrix that the engine returned.
const SHEET_PREFIX = /^(?:'(?:[^']|'')+'|[^'!:]+)!/;
const COLUMNS = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/;
const ROWS = /^\$?([1-9][0-9]{0,6}):\$?([1-9][0-9]{0,6})$/;

function columnNumber(letters: string): number | undefined {
  const parsed = parseCellAddress(`${letters}1`);
  return parsed.ok ? parsed.column : undefined;
}

const DEFINED_NAME = /^[\p{L}_\\][\p{L}\p{M}\p{N}_.\\]*$/u;

// True when a range argument is neither one plain reference (see `declaredShape`) nor one defined
// name, so the engine computes it (`A1:A3*1`, `INDEX(...)`, `(A1:A3)`). PR #29 review round 1,
// owner decision 2026-11-25, "Computed lookup ranges".
export function isComputedRange(text: string): boolean {
  if (declaredShape(text) !== undefined) return false;
  return !DEFINED_NAME.test(text.trim().replace(SHEET_PREFIX, ''));
}

export function declaredShape(text: string): DeclaredShape | undefined {
  const body = text.trim().replace(SHEET_PREFIX, '');
  const columns = COLUMNS.exec(body);
  if (columns !== null) {
    const a = columnNumber(columns[1] ?? '');
    const b = columnNumber(columns[2] ?? '');
    if (a === undefined || b === undefined) return undefined;
    return { rows: MAX_ROW, columns: Math.abs(a - b) + 1 };
  }
  const rows = ROWS.exec(body);
  if (rows !== null) {
    const a = Number(rows[1]);
    const b = Number(rows[2]);
    if (a > MAX_ROW || b > MAX_ROW) return undefined;
    return { rows: Math.abs(a - b) + 1, columns: MAX_COLUMN };
  }
  const corners = body.split(':');
  if (corners.length > 2) return undefined;
  const first = parseCellAddress(corners[0]);
  const second = parseCellAddress(corners[1] ?? corners[0]);
  if (!first.ok || !second.ok) return undefined;
  return {
    rows: Math.abs(first.row - second.row) + 1,
    columns: Math.abs(first.column - second.column) + 1,
  };
}
