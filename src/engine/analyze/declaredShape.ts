import { MAX_COLUMN, MAX_ROW, parseCellAddress } from '../../model/address';
import { namesUsedBy, resolveIn, resolveInDefinition } from '../formula/names';
import type { DefinitionIndex, NameDefinition } from '../formula/names';
import type { DeclaredShape } from '../lookup/vector';

// The size of a range argument as it is written, when the whole argument is one plain reference:
// `A1:C3`, `A:C` (whole columns), `2:5` (whole rows) or one cell, with an optional sheet prefix.
// Anything else (a name, a call, an operator) gives undefined, and the caller falls back to the
// size of the matrix that the engine returned.
// The prefix is a quoted sheet name or an unquoted one made of letters, digits, `_` and `.`, so an
// operator before a qualifier (`1*Data!A1:A3`) is not part of the prefix (PR #29 review round 2,
// blocking 4). An optional `[n]` link index may come first.
const SHEET_PREFIX = /^(?:\[\d+\])?(?:'(?:[^']|'')+'|[\p{L}\p{M}\p{N}_.]+)!/u;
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

// The text of a plain reference without its sheet qualifiers: the one in front, and the one that
// may stand before the second endpoint (`Data!A:Data!C`, `'My Data'!A1:'My Data'!C2`).
function withoutQualifiers(text: string): string {
  const body = text.trim().replace(SHEET_PREFIX, '');
  const colon = body.indexOf(':');
  if (colon < 0) return body;
  return body.slice(0, colon + 1) + body.slice(colon + 1).replace(SHEET_PREFIX, '');
}

export function declaredShape(text: string): DeclaredShape | undefined {
  const body = withoutQualifiers(text);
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

// The declared size of a range argument that is one defined name: the size of what the name's
// definition says. A name written in the cell resolves local first (the sheet of the formula, or
// the qualifier), and a name inside a definition resolves at workbook scope, as the engine reads
// it (2026-11-24 decision; hyperformulaFacts.test.ts, "PR #28 review round 2, blocking 1"). A
// chain of names is followed, each definition once. Anything else gives undefined, and the caller
// falls back to the size of the matrix (PR #29 review round 2, blocking 5).
export function declaredShapeOf(
  text: string,
  formulaSheet: string,
  index: DefinitionIndex,
): DeclaredShape | undefined {
  const direct = declaredShape(text);
  if (direct !== undefined) return direct;
  const only = oneName(text);
  if (only === undefined) return undefined;
  const visited = new Set<NameDefinition>();
  let def = resolveIn(only, formulaSheet, index);
  while (def !== undefined && def.usable && !visited.has(def)) {
    visited.add(def);
    const shape = declaredShape(def.text);
    if (shape !== undefined) return shape;
    const inner = oneName(def.text);
    if (inner === undefined) return undefined;
    def = resolveInDefinition(inner, index);
  }
  return undefined;
}

function oneName(text: string): ReturnType<typeof namesUsedBy>[number] | undefined {
  const body = text.trim().replace(SHEET_PREFIX, '');
  if (!DEFINED_NAME.test(body)) return undefined;
  const uses = namesUsedBy(text);
  return uses.length === 1 ? uses[0] : undefined;
}
