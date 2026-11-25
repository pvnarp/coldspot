import { formulaCell } from './formulaCell';
import type { FormulaToken } from './tokenize';

// Shared reader for the front of a reference operand (design, "Name expansion" and "Table shape").
// Pure, over the token stream. An operand is: an optional link prefix (`[n]`, or the quoted
// `'[n]Sheet'`), an optional sheet part, then `!`, then the item (a cell, column, row or name).
//
// The sheet part is an unquoted run of touching tokens that the tokenizer may split
// (`2025Q1` is a number then a name, `2025.01.Plan` is a number, a `.` and a name), a quoted
// name, or a 3D pair of those joined by `:` (`Jan:Dec`, `Jan:2025Q4`, `'Jan':'Dec Plan'`).
// A bracket that follows a name (`Sales[2025]`) is a structured reference, never a link.

export interface SheetQualifier {
  link: boolean; // written with a link prefix to another file (index 1 or more)
  sheets: string[]; // unquoted sheet names as written: none after a bare `[1]!`, one, or two for a 3D pair
  itemStart: number; // index of the token after `!`
  workbook?: true; // `[0]!`: the current workbook, so the item is read at workbook scope
}

const LINK_BRACKET = /^\[\d+\]$/;
const LINK_QUOTED_PREFIX = /^'\[(\d+)\]/;
const LINK_TEXT_PREFIX = /^\[\d+\]/;

// Link index 0 is the current workbook, not another file.
function isCurrentWorkbook(digits: string): boolean {
  return Number(digits) === 0;
}

function isOperator(t: FormulaToken | undefined, text: string): t is FormulaToken {
  return t !== undefined && t.kind === 'operator' && t.text === text;
}

function touchesPrevious(tokens: readonly FormulaToken[], index: number): boolean {
  const t = tokens[index];
  const prev = tokens[index - 1];
  return t !== undefined && prev !== undefined && prev.end === t.start;
}

// Text of a quoted sheet name without its quotes, with `''` read as `'`.
function unquote(text: string): string {
  const closed = text.length >= 2 && text.endsWith("'");
  return text.slice(1, closed ? -1 : undefined).replace(/''/g, "'");
}

// A cell as formula text writes it (`formulaCell.ts`), so a padded row (`H01`) is a cell here too
// (PR #32 review round 2, blocking).
function isCellAddress(text: string): boolean {
  return formulaCell(text) !== null;
}

// A column such as `A` or `$XFD`. The address parser decides whether letters and dollar signs
// form a valid column. It only means a column when both ends of a range are columns (`A:C`).
export function isColumnLetters(text: string): boolean {
  const bare = text.startsWith('$') ? text.slice(1) : text;
  return /^[A-Za-z]{1,3}$/.test(bare) && isCellAddress(`${bare}1`);
}

function skipWhitespaceBack(tokens: readonly FormulaToken[], from: number): number {
  let j = from;
  while (tokens[j]?.kind === 'whitespace') j -= 1;
  return j;
}

function skipWhitespaceForward(tokens: readonly FormulaToken[], from: number): number {
  let j = from;
  while (tokens[j]?.kind === 'whitespace') j += 1;
  return j;
}

function isOpenParen(t: FormulaToken | undefined): boolean {
  return t !== undefined && t.kind === 'paren' && t.text === '(';
}

interface SheetAtom {
  text: string;
  end: number; // index after the atom
}

// One sheet name at `pos`: a quoted name, or a run of touching name, number and `.` tokens.
function readSheetAtom(tokens: readonly FormulaToken[], pos: number): SheetAtom | null {
  const first = tokens[pos];
  if (first === undefined) return null;
  if (first.kind === 'sheetName') return { text: unquote(first.text), end: pos + 1 };
  if (first.kind !== 'name' && first.kind !== 'number') return null;
  let text = first.text;
  let j = pos + 1;
  for (; j < tokens.length; j += 1) {
    const t = tokens[j] as FormulaToken;
    const partOfName = t.kind === 'name' || t.kind === 'number' || isOperator(t, '.');
    if (!partOfName || !touchesPrevious(tokens, j)) break;
    text += t.text;
  }
  return { text, end: j };
}

// True when the token at `index` begins a cell, a column, a row or a range of them, which is the
// only thing a 3D sheet pair can be followed by. A name is not one, so `Cap:Limits!Rate` is two
// named endpoints and not a 3D pair.
function startsReference(tokens: readonly FormulaToken[], index: number): boolean {
  const t = tokens[index];
  if (t === undefined) return false;
  if (t.kind === 'number') return true; // a row, `1:2`
  if (t.kind !== 'name') return false;
  if (isOpenParen(tokens[index + 1])) return false;
  if (t.text.startsWith('$') || isCellAddress(t.text)) return true;
  if (!isColumnLetters(t.text)) return false;
  const colon = skipWhitespaceForward(tokens, index + 1);
  if (!isOperator(tokens[colon], ':')) return false;
  const other = tokens[skipWhitespaceForward(tokens, colon + 1)];
  return other !== undefined && other.kind === 'name' && isColumnLetters(other.text);
}

// Reads the qualifier that starts at token `pos`, or null when no operand with a `!` starts there.
export function readQualifier(tokens: readonly FormulaToken[], pos: number): SheetQualifier | null {
  const first = tokens[pos];
  if (first === undefined) return null;
  let link = false;
  let workbook = false;
  let firstQuoted = false;
  const sheets: string[] = [];
  let p: number;
  if (first.kind === 'bracket') {
    // `Sales[2025]` is a structured reference: a link bracket does not follow a name.
    const before = tokens[pos - 1];
    if (!LINK_BRACKET.test(first.text)) return null;
    if (before !== undefined && before.kind === 'name' && before.end === first.start) return null;
    const current = isCurrentWorkbook(first.text.slice(1, -1));
    link = !current;
    p = pos + 1;
    if (touchesPrevious(tokens, p)) {
      const atom = readSheetAtom(tokens, p);
      if (atom !== null) {
        sheets.push(atom.text);
        p = atom.end;
      }
    }
    workbook = current && sheets.length === 0;
  } else if (first.kind === 'sheetName' && LINK_QUOTED_PREFIX.test(first.text)) {
    link = !isCurrentWorkbook((LINK_QUOTED_PREFIX.exec(first.text) as RegExpExecArray)[1] as string);
    sheets.push(unquote(first.text).replace(LINK_TEXT_PREFIX, ''));
    p = pos + 1;
  } else {
    const atom = readSheetAtom(tokens, pos);
    if (atom === null) return null;
    firstQuoted = first.kind === 'sheetName';
    sheets.push(atom.text);
    p = atom.end;
  }
  // A 3D pair: a second sheet joined by `:`, which needs the `!` right after it.
  if (isOperator(tokens[p], ':') && sheets.length > 0) {
    if (!touchesPrevious(tokens, p)) return null;
    // Excel writes a sheet range with a space in a name as `'First:Second'!`, so an unquoted
    // first part before a quoted sheet (`Tier:'Rate Card'!B4`) is a name and a sheet reference.
    if (!link && !firstQuoted && tokens[p + 1]?.kind === 'sheetName') return null;
    const second = touchesPrevious(tokens, p + 1) ? readSheetAtom(tokens, p + 1) : null;
    if (second === null || !isOperator(tokens[second.end], '!') || !touchesPrevious(tokens, second.end)) return null;
    const itemStart = second.end + 1;
    // Without a link, the pair is 3D only when a reference follows and the first part cannot be
    // a cell. Otherwise the first part is a range end and the second part starts a new operand.
    if (!link && (isCellAddress(sheets[0] as string) || !startsReference(tokens, itemStart))) return null;
    return { link, sheets: [sheets[0] as string, second.text], itemStart };
  }
  if (isOperator(tokens[p], '!') && touchesPrevious(tokens, p)) {
    return workbook ? { link, sheets, itemStart: p + 1, workbook: true } : { link, sheets, itemStart: p + 1 };
  }
  return null;
}

// True for a qualifier that names exactly one sheet of this workbook: not a link, not a 3D pair
// and not a quoted name that holds a `:` (`'Jan:Dec'!A1`).
export function isPlainSheet(q: SheetQualifier): boolean {
  return !q.link && q.sheets.length === 1 && !(q.sheets[0] as string).includes(':');
}

// True when the item at token `item` is one end of a range whose other end is a column too, so
// both ends are column references (`A:C`) and neither is a name. `start` is the index where the
// operand begins (its qualifier, if any). The other end may carry its own qualifier
// (`A:Sheet2!C`) and must not be a function call (`Cap:IF(...)` is a name and a call).
export function isColumnRangeEnd(tokens: readonly FormulaToken[], start: number, item: number): boolean {
  const colonBefore = skipWhitespaceBack(tokens, start - 1);
  if (isOperator(tokens[colonBefore], ':')) {
    const other = tokens[skipWhitespaceBack(tokens, colonBefore - 1)];
    if (other !== undefined && other.kind === 'name' && isColumnLetters(other.text)) return true;
  }
  const colonAfter = skipWhitespaceForward(tokens, item + 1);
  if (isOperator(tokens[colonAfter], ':')) {
    const at = skipWhitespaceForward(tokens, colonAfter + 1);
    const q = readQualifier(tokens, at);
    const itemAt = q === null ? at : q.itemStart;
    const other = tokens[itemAt];
    if (other !== undefined && other.kind === 'name' && isColumnLetters(other.text) && !isOpenParen(tokens[itemAt + 1])) {
      return true;
    }
  }
  return false;
}
