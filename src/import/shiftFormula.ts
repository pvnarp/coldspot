import { tokenizeFormula, type FormulaToken } from '../engine/formula/tokenize';
import { formatColumn, MAX_COLUMN, MAX_ROW } from '../model/address';

// Moves the relative references of a formula by a number of columns and rows, the way a shared
// formula is filled from its master cell to another cell. Only reference tokens change. Text inside
// a string, a quoted sheet name, a bracket or an error literal is never touched, which is the
// difference from the expansion SheetJS 0.20.3 does with a regular expression over the whole text.
//
// Covered: `A1`, `$A1`, `A$1`, `$A$1`, ranges of those, sheet-qualified references, whole-column
// ranges (`A:B`) and whole-row ranges (`1:3`). A relative reference that moves past the edge of the
// sheet wraps around (Apache POI wraps when it decodes a shared formula). What Excel does with a
// persisted shared group that crosses the sheet edge is unverified: Microsoft documents `#REF!` for
// an out-of-bounds copy, and no Excel readback has been made. Limit: a defined name of one to three
// letters between two colons (`ab:cd`) reads as a whole-column range.

const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})$/;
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

function followsAsFunctionOrQualifier(next: FormulaToken | undefined): boolean {
  if (next === undefined) return false;
  if (next.kind === 'bracket') return true;
  if (next.kind === 'paren' && next.text === '(') return true;
  return next.kind === 'operator' && next.text === '!';
}

function isSheetPart(token: FormulaToken | undefined): token is FormulaToken {
  return token !== undefined && (token.kind === 'name' || token.kind === 'sheetName' || token.kind === 'number');
}

function isBang(token: FormulaToken | undefined): boolean {
  return token !== undefined && token.kind === 'operator' && token.text === '!';
}

// The indexes of the tokens that make up a sheet-qualified prefix: the sheet name before a `!`, and
// for a 3D reference every sheet name of `first:last!`. These are sheet names, never cell references,
// so `Q1:Q4!B5` keeps `Q1:Q4` and moves only `B5`. A range whose second end names the sheet again
// (`Data!A1:Data!B5`) has two prefixes of one name each, and both ends are cells.
function sheetPrefixIndexes(tokens: readonly FormulaToken[]): Set<number> {
  const prefix = new Set<number>();
  tokens.forEach((token, index) => {
    if (token.kind !== 'operator' || token.text !== '!') return;
    let at = index - 1;
    if (!isSheetPart(tokens[at])) return;
    prefix.add(at);
    for (;;) {
      const colon = tokens[at - 1];
      if (colon === undefined || colon.kind !== 'operator' || colon.text !== ':' || !isSheetPart(tokens[at - 2])) break;
      // `Data!A1:Data!B5`: the part before the colon follows its own `!`, so it is a cell, not a sheet.
      if (isBang(tokens[at - 3])) break;
      at -= 2;
      prefix.add(at);
    }
  });
  return prefix;
}

export function shiftFormula(formula: string, columnDelta: number, rowDelta: number): string {
  if (columnDelta === 0 && rowDelta === 0) return formula;
  const tokens = tokenizeFormula(formula);
  const replaced = new Map<number, string>();
  const prefix = sheetPrefixIndexes(tokens);

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined || replaced.has(i) || prefix.has(i) || !isReferenceCandidate(token)) continue;
    const next = tokens[i + 1];

    const cell = token.kind === 'name' ? CELL.exec(token.text) : null;
    if (cell !== null) {
      const row = Number(cell[4]);
      if (columnNumber(cell[2] ?? '') <= MAX_COLUMN && row <= MAX_ROW && !followsAsFunctionOrQualifier(next)) {
        replaced.set(
          i,
          movedColumn(cell[1] ?? '', cell[2] ?? '', columnDelta) + movedRow(cell[3] ?? '', cell[4] ?? '', rowDelta),
        );
      }
      continue;
    }

    // Whole-column and whole-row ranges: two ends of one kind joined by a colon with nothing between.
    // The right end may repeat the sheet (`Abc!A:Abc!B`), which is skipped to reach it.
    if (next === undefined || next.kind !== 'operator' || next.text !== ':') continue;
    let right = i + 2;
    if (isSheetPart(tokens[right]) && isBang(tokens[right + 1])) right += 2;
    const afterColon = tokens[right];
    if (!isReferenceCandidate(afterColon)) continue;
    const rowLeft = ROW_ONLY.exec(token.text);
    const rowRight = ROW_ONLY.exec(afterColon.text);
    if (rowLeft !== null && rowRight !== null && Number(rowLeft[2]) <= MAX_ROW && Number(rowRight[2]) <= MAX_ROW) {
      replaced.set(i, movedRow(rowLeft[1] ?? '', rowLeft[2] ?? '', rowDelta));
      replaced.set(right, movedRow(rowRight[1] ?? '', rowRight[2] ?? '', rowDelta));
      continue;
    }
    const columnLeft = token.kind === 'name' ? COLUMN_ONLY.exec(token.text) : null;
    const columnRight = afterColon.kind === 'name' ? COLUMN_ONLY.exec(afterColon.text) : null;
    const after = tokens[right + 1];
    if (
      columnLeft !== null &&
      columnRight !== null &&
      columnNumber(columnLeft[2] ?? '') <= MAX_COLUMN &&
      columnNumber(columnRight[2] ?? '') <= MAX_COLUMN &&
      !followsAsFunctionOrQualifier(after)
    ) {
      replaced.set(i, movedColumn(columnLeft[1] ?? '', columnLeft[2] ?? '', columnDelta));
      replaced.set(right, movedColumn(columnRight[1] ?? '', columnRight[2] ?? '', columnDelta));
    }
  }

  return tokens.map((token, index) => replaced.get(index) ?? token.text).join('');
}
