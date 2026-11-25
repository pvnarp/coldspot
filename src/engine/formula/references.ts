import { MAX_COLUMN, MAX_ROW, parseCellAddress } from '../../model/address';
import { isColumnLetters, readQualifier } from './qualifier';
import { tokenizeFormula, type FormulaToken } from './tokenize';

// The cells a formula or argument text names (design, Components, "Volatile reach": "its text
// names that cell, or a range that holds it"). Pure: it reads the text only. It is used to decide
// whether a lookup argument reads a cell with volatile reach, so it errs on the side of reading
// more: a 3D reference reads its rectangle on every sheet, and a reference in a defined name with
// no sheet reads its rectangle on every sheet. A reference to another file reads nothing here.
// What a function such as OFFSET or INDIRECT computes from its arguments is not followed.

export interface ReadBox {
  /** Sheet name as written, or null for every sheet. */
  sheet: string | null;
  /** 1-based, inclusive. */
  column1: number;
  row1: number;
  column2: number;
  row2: number;
}

type Corner =
  | { kind: 'cell'; column: number; row: number }
  | { kind: 'column'; column: number }
  | { kind: 'row'; row: number };

interface Operand {
  corner: Corner;
  /** undefined when no sheet is written, null for every sheet (3D), or the sheet name. */
  sheet: string | null | undefined;
  external: boolean;
  next: number;
}

function skipWhitespace(tokens: readonly FormulaToken[], from: number): number {
  let i = from;
  while (tokens[i]?.kind === 'whitespace') i += 1;
  return i;
}

// A cell as formula text writes it. Unlike a request address (8.2), the row may have leading
// zeros: HyperFormula 3.5.0 reads `H01` as `H1` (PR #30 review round 3, blocking 2).
const FORMULA_CELL = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;

// The canonical address (`H1`) of a cell as formula text writes it, with the row's leading zeros
// read the way HyperFormula reads them, or null. Table shape uses it too, so both read a cell the
// same way (PR #32 review round 1, blocking 1).
export function formulaCellCanonical(text: string): string | null {
  const match = FORMULA_CELL.exec(text);
  if (match === null) return null;
  const parsed = parseCellAddress(`${match[1] as string}${Number(match[2])}`);
  return parsed.ok ? parsed.canonical : null;
}

function formulaCell(text: string): { column: number; row: number } | null {
  const match = FORMULA_CELL.exec(text);
  if (match === null) return null;
  const row = Number(match[2]);
  const column = parseCellAddress(`${match[1] as string}1`);
  if (!column.ok || row < 1 || row > MAX_ROW) return null;
  return { column: column.column, row };
}

function cornerOf(token: FormulaToken | undefined): Corner | null {
  if (token === undefined) return null;
  if (token.kind === 'name') {
    const at = formulaCell(token.text);
    if (at !== null) return { kind: 'cell', column: at.column, row: at.row };
    if (isColumnLetters(token.text)) {
      const column = parseCellAddress(`${token.text.replace('$', '')}1`);
      if (column.ok) return { kind: 'column', column: column.column };
    }
    const row = /^\$?(\d+)$/.exec(token.text);
    if (row !== null) return { kind: 'row', row: Number(row[1]) };
    return null;
  }
  if (token.kind === 'number' && /^\d+$/.test(token.text)) return { kind: 'row', row: Number(token.text) };
  return null;
}

function readOperand(tokens: readonly FormulaToken[], pos: number): Operand | null {
  const q = readQualifier(tokens, pos);
  const at = q === null ? pos : q.itemStart;
  const corner = cornerOf(tokens[at]);
  if (corner === null) return null;
  // A call such as LOG10(...) is not a reference.
  const after = tokens[at + 1];
  if (after !== undefined && after.kind === 'paren' && after.text === '(') return null;
  let sheet: string | null | undefined;
  if (q === null || q.sheets.length === 0) sheet = undefined;
  else if (q.sheets.length === 1 && !(q.sheets[0] as string).includes(':')) sheet = q.sheets[0] as string;
  else sheet = null;
  return { corner, sheet, external: q !== null && q.link, next: at + 1 };
}

function boxOf(a: Corner, b: Corner): Omit<ReadBox, 'sheet'> | null {
  if (a.kind === 'cell' && b.kind === 'cell') {
    return {
      column1: Math.min(a.column, b.column),
      row1: Math.min(a.row, b.row),
      column2: Math.max(a.column, b.column),
      row2: Math.max(a.row, b.row),
    };
  }
  if (a.kind === 'column' && b.kind === 'column') {
    return { column1: Math.min(a.column, b.column), row1: 1, column2: Math.max(a.column, b.column), row2: MAX_ROW };
  }
  if (a.kind === 'row' && b.kind === 'row') {
    return { column1: 1, row1: Math.min(a.row, b.row), column2: MAX_COLUMN, row2: Math.max(a.row, b.row) };
  }
  return null;
}

// The rectangles the text names. `fallbackSheet` is the sheet of a reference with no sheet
// written: the formula's own sheet for a cell, or null (every sheet) for a defined name.
export function boxesReadBy(text: string, fallbackSheet: string | null): ReadBox[] {
  const tokens = tokenizeFormula(text);
  const out: ReadBox[] = [];
  let i = 0;
  while (i < tokens.length) {
    const first = readOperand(tokens, i);
    if (first === null) {
      i += 1;
      continue;
    }
    let corner2: Corner | null = null;
    let next = first.next;
    const colon = skipWhitespace(tokens, first.next);
    const colonToken = tokens[colon];
    if (colonToken !== undefined && colonToken.kind === 'operator' && colonToken.text === ':') {
      const second = readOperand(tokens, skipWhitespace(tokens, colon + 1));
      if (second !== null) {
        corner2 = second.corner;
        next = second.next;
      }
    }
    i = next;
    if (first.external) continue;
    // Without a range operator only a cell is a reference: `2` and `A` alone are a number and a name.
    if (corner2 === null && first.corner.kind !== 'cell') continue;
    const box = boxOf(first.corner, corner2 ?? first.corner);
    if (box === null) continue;
    const sheet = first.sheet === undefined ? fallbackSheet : first.sheet;
    out.push({ sheet, ...box });
  }
  return out;
}
