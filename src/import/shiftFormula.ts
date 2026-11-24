import { readQualifier } from '../engine/formula/qualifier';
import { tokenizeFormula, type FormulaToken } from '../engine/formula/tokenize';
import { formatColumn, MAX_COLUMN, MAX_ROW } from '../model/address';

// Moves the relative references of a formula by a number of columns and rows, the way a shared
// formula is filled from its master cell to another cell. Only reference tokens change. Text inside
// a string, a quoted sheet name, a bracket or an error literal is never touched, which is the
// difference from the expansion SheetJS 0.20.3 does with a regular expression over the whole text.
//
// The formula is read forward. At each operand start `readQualifier` (the reader the engine uses)
// decides whether a sheet qualifier precedes a `!`: a plain, quoted or 3D sheet, a name the tokenizer
// splits (`2025Q1`) or a link prefix. The tokens of a qualifier are never shifted. The item after the
// `!`, or an unqualified item, is shifted as a cell, a column or a row. A range is the two items
// around a colon, each with or without its own qualifier and with any whitespace between.
//
// Covered: `A1`, `$A1`, `A$1`, `$A$1`, ranges of those, sheet-qualified references, whole-column
// ranges (`A:B`) and whole-row ranges (`1:3`). A relative reference that moves past the edge of the
// sheet wraps around (Apache POI wraps when it decodes a shared formula). What Excel does with a
// persisted shared group that crosses the sheet edge is unverified: Microsoft documents `#REF!` for
// an out-of-bounds copy, and no Excel readback has been made.
//
// Limits: a defined name of one to three letters between two colons (`ab:cd`) reads as a whole-column
// range. `readQualifier` reads `Q1:Q4!B5` as a cell range ending at a qualified cell, but existing
// shared-formula tests fix it as a 3D pair, so a first end that is a plain cell address followed by a
// touching colon and a second sheet that is a plain cell-shaped name or a quoted name (`Q1:'Q 4'!B5`)
// is kept as a 3D prefix here. The first end of `A1:'My Data'!B5` is therefore not moved.

const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})$/;
const BARE_CELL = /^[A-Za-z]{1,3}[1-9][0-9]{0,6}$/;
const COLUMN_ONLY = /^(\$?)([A-Za-z]{1,3})$/;
const ROW_ONLY = /^(\$?)([1-9][0-9]{0,6})$/;

function columnNumber(letters: string): number {
  let column = 0;
  for (const letter of letters.toUpperCase()) column = column * 26 + (letter.charCodeAt(0) - 64);
  return column;
}

function wrap(value: number, limit: number): number {
  return ((((value - 1) % limit) + limit) % limit) + 1;
}

// The column text after the move, or the original text when the column is fixed, unmoved or invalid.
function movedColumn(absolute: string, letters: string, delta: number): string {
  const column = columnNumber(letters);
  if (absolute === '$' || delta === 0 || column > MAX_COLUMN) return `${absolute}${letters}`;
  return formatColumn(wrap(column + delta, MAX_COLUMN));
}

function movedRow(absolute: string, digits: string, delta: number): string {
  const row = Number(digits);
  if (absolute === '$' || delta === 0 || row > MAX_ROW) return `${absolute}${digits}`;
  return String(wrap(row + delta, MAX_ROW));
}

function isReferenceCandidate(token: FormulaToken | undefined): token is FormulaToken {
  return token !== undefined && (token.kind === 'name' || token.kind === 'number');
}

function isOperator(token: FormulaToken | undefined, text: string): token is FormulaToken {
  return token !== undefined && token.kind === 'operator' && token.text === text;
}

function followsAsFunctionOrQualifier(next: FormulaToken | undefined): boolean {
  if (next === undefined) return false;
  if (next.kind === 'bracket') return true;
  if (next.kind === 'paren' && next.text === '(') return true;
  return isOperator(next, '!');
}

function skipWhitespace(tokens: readonly FormulaToken[], from: number): number {
  let at = from;
  while (tokens[at]?.kind === 'whitespace') at += 1;
  return at;
}

// The index of the item after a qualifier that starts at `at`, or undefined when none starts there.
function itemAfterQualifier(tokens: readonly FormulaToken[], at: number): number | undefined {
  const qualifier = readQualifier(tokens, at);
  if (qualifier !== null) return qualifier.itemStart;
  return itemAfterCellShapedPair(tokens, at);
}

// `Q1:Q4!B5` and `Q1:'Q 4'!B5`: a plain cell-shaped first part, a touching colon and a second sheet
// that is a quoted name or cell-shaped. `readQualifier` leaves these as a range, and the existing
// shared-formula tests fix them as a 3D prefix (see the limits above).
function itemAfterCellShapedPair(tokens: readonly FormulaToken[], at: number): number | undefined {
  const first = tokens[at];
  const colon = tokens[at + 1];
  const second = tokens[at + 2];
  const bang = tokens[at + 3];
  if (first === undefined || first.kind !== 'name' || !BARE_CELL.test(first.text)) return undefined;
  if (!isOperator(colon, ':') || colon.start !== first.end) return undefined;
  if (second === undefined || second.start !== colon.end) return undefined;
  const quoted = second.kind === 'sheetName' && !second.text.startsWith("'[");
  const cellShaped = second.kind === 'name' && BARE_CELL.test(second.text);
  if (!quoted && !cellShaped) return undefined;
  if (!isOperator(bang, '!') || bang.start !== second.end) return undefined;
  return at + 4;
}

// Records the moved text of the item at `at`, and of the other end when it is a whole-row or
// whole-column range.
function shiftItem(
  tokens: readonly FormulaToken[],
  at: number,
  replaced: Map<number, string>,
  columnDelta: number,
  rowDelta: number,
): void {
  const token = tokens[at];
  if (!isReferenceCandidate(token) || replaced.has(at)) return;

  const cell = token.kind === 'name' ? CELL.exec(token.text) : null;
  if (cell !== null) {
    const row = Number(cell[4]);
    if (columnNumber(cell[2] ?? '') <= MAX_COLUMN && row <= MAX_ROW && !followsAsFunctionOrQualifier(tokens[at + 1])) {
      replaced.set(
        at,
        movedColumn(cell[1] ?? '', cell[2] ?? '', columnDelta) + movedRow(cell[3] ?? '', cell[4] ?? '', rowDelta),
      );
    }
    return;
  }

  // Whole-column and whole-row ranges: two items of one kind joined by a colon. The right item may
  // carry its own qualifier (`Data!A:Data!B`) and whitespace may surround the colon.
  const colon = skipWhitespace(tokens, at + 1);
  if (!isOperator(tokens[colon], ':')) return;
  const rightStart = skipWhitespace(tokens, colon + 1);
  const rightAt = readQualifier(tokens, rightStart)?.itemStart ?? rightStart;
  const right = tokens[rightAt];
  if (!isReferenceCandidate(right)) return;

  const rowLeft = ROW_ONLY.exec(token.text);
  const rowRight = ROW_ONLY.exec(right.text);
  if (rowLeft !== null && rowRight !== null && Number(rowLeft[2]) <= MAX_ROW && Number(rowRight[2]) <= MAX_ROW) {
    replaced.set(at, movedRow(rowLeft[1] ?? '', rowLeft[2] ?? '', rowDelta));
    replaced.set(rightAt, movedRow(rowRight[1] ?? '', rowRight[2] ?? '', rowDelta));
    return;
  }
  const columnLeft = token.kind === 'name' ? COLUMN_ONLY.exec(token.text) : null;
  const columnRight = right.kind === 'name' ? COLUMN_ONLY.exec(right.text) : null;
  if (
    columnLeft !== null &&
    columnRight !== null &&
    columnNumber(columnLeft[2] ?? '') <= MAX_COLUMN &&
    columnNumber(columnRight[2] ?? '') <= MAX_COLUMN &&
    !followsAsFunctionOrQualifier(tokens[rightAt + 1])
  ) {
    replaced.set(at, movedColumn(columnLeft[1] ?? '', columnLeft[2] ?? '', columnDelta));
    replaced.set(rightAt, movedColumn(columnRight[1] ?? '', columnRight[2] ?? '', columnDelta));
  }
}

export function shiftFormula(formula: string, columnDelta: number, rowDelta: number): string {
  if (columnDelta === 0 && rowDelta === 0) return formula;
  const tokens = tokenizeFormula(formula);
  const replaced = new Map<number, string>();

  let at = 0;
  while (at < tokens.length) {
    // The tokens of a qualifier are skipped, so none of them is read as a cell, a column or a row.
    const item = itemAfterQualifier(tokens, at) ?? at;
    shiftItem(tokens, item, replaced, columnDelta, rowDelta);
    at = item + 1;
  }

  return tokens.map((token, index) => replaced.get(index) ?? token.text).join('');
}
