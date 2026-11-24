import { parseCellAddress } from '../../model/address';
import { hasIndexOrOffsetCall, type FormulaCall } from './calls';
import { expandNames, resolveName, type NameDefinition, type NameUse } from './names';
import { tokenizeFormula, type FormulaToken } from './tokenize';

// Table shape (design, "Table shape (pure, 9.12)"). Reads the text of the table argument of a
// VLOOKUP or HLOOKUP and the stored text of the definitions it names. It never asks the engine.

// 'oneCell': a reference or range of one cell, or a name (or chain of names) that ends in one cell reference.
// 'containsIndexOrOffset': the argument contains a call to INDEX or OFFSET at any depth, or uses a loaded,
//                          non-circular defined name whose walk visits a definition that contains such a call.
// 'other': anything else, including ranges of several cells and whole rows or columns.
export type TableShape = 'oneCell' | 'containsIndexOrOffset' | 'other';

function trimWhitespace(tokens: readonly FormulaToken[]): FormulaToken[] {
  let from = 0;
  let to = tokens.length;
  while (from < to && (tokens[from] as FormulaToken).kind === 'whitespace') from += 1;
  while (to > from && (tokens[to - 1] as FormulaToken).kind === 'whitespace') to -= 1;
  return tokens.slice(from, to);
}

function isBang(t: FormulaToken | undefined): boolean {
  return t !== undefined && t.kind === 'operator' && t.text === '!';
}

function isColon(t: FormulaToken | undefined): boolean {
  return t !== undefined && t.kind === 'operator' && t.text === ':';
}

function skipWhitespace(tokens: readonly FormulaToken[], from: number): number {
  let i = from;
  while (tokens[i]?.kind === 'whitespace') i += 1;
  return i;
}

// A sheet qualifier read at the front of an operand. `none`: no qualifier. `sheet`: one sheet,
// quoted or not, in lower case for comparing. `invalid`: an external reference (`[1]Sheet!`,
// `'[1]Sheet'!`, `[1]!`) or a range of sheets (`Jan:Dec!`, `'Jan:Dec'!`, `'Jan':'Dec'!`), which
// is never a one-cell reference (design step 6 puts external references under `other`).
type Qualifier =
  | { kind: 'none'; next: number }
  | { kind: 'sheet'; sheet: string; next: number }
  | { kind: 'invalid'; next: number };

const EXTERNAL_QUOTED = /^'\[\d+\]/;

function isQualifierRunToken(t: FormulaToken): boolean {
  return t.kind === 'name' || t.kind === 'number' || (t.kind === 'operator' && t.text === ':');
}

function readQualifier(tokens: readonly FormulaToken[], pos: number): Qualifier {
  const first = tokens[pos];
  if (first === undefined) return { kind: 'none', next: pos };
  if (first.kind === 'bracket') return { kind: 'invalid', next: pos }; // `[1]Sheet!A1`, `[1]!A1`
  if (first.kind === 'sheetName') {
    if (isBang(tokens[pos + 1])) {
      const inner = unquote(first.text);
      if (EXTERNAL_QUOTED.test(first.text) || inner.includes(':')) return { kind: 'invalid', next: pos };
      return { kind: 'sheet', sheet: inner.toLowerCase(), next: pos + 2 };
    }
    // `'Jan':'Dec'!A1`
    if (isColon(tokens[pos + 1]) && tokens[pos + 2]?.kind === 'sheetName' && isBang(tokens[pos + 3])) {
      return { kind: 'invalid', next: pos };
    }
    return { kind: 'none', next: pos };
  }
  // An unquoted sheet name is a run of touching tokens: one name (`Data`), or a number then a
  // name (`2025Q1`). A `:` in the run makes it a range of sheets (`Jan:Dec`).
  let j = pos;
  while (j < tokens.length && isQualifierRunToken(tokens[j] as FormulaToken)) {
    if (j > pos && (tokens[j - 1] as FormulaToken).end !== (tokens[j] as FormulaToken).start) break;
    j += 1;
  }
  if (j > pos && isBang(tokens[j]) && (tokens[j - 1] as FormulaToken).end === (tokens[j] as FormulaToken).start) {
    const run = tokens.slice(pos, j);
    if (run.some((t) => t.kind === 'operator')) return { kind: 'invalid', next: pos };
    return { kind: 'sheet', sheet: run.map((t) => t.text).join('').toLowerCase(), next: j + 1 };
  }
  return { kind: 'none', next: pos };
}

// Text of a quoted sheet name without its quotes, with `''` read as `'`.
function unquote(text: string): string {
  const closed = text.length >= 2 && text.endsWith("'");
  return text.slice(1, closed ? -1 : undefined).replace(/''/g, "'");
}

// Canonical address of a cell token. The address parser decides where `$` may stand, so `A$$1`
// and `A1$` are not cells.
function canonicalOf(token: FormulaToken | undefined): string | null {
  if (token === undefined || token.kind !== 'name') return null;
  const parsed = parseCellAddress(token.text);
  return parsed.ok ? parsed.canonical : null;
}

// Design step 3: one cell address, or two corners with the same canonical address, with an
// optional sheet qualifier. The second corner may repeat the first corner's qualifier (the
// same sheet) or leave it out. Spaces around the range operator are allowed, as the stored
// formula grammar allows them; a space between two references is not the range operator.
function isOneCellReference(trimmed: readonly FormulaToken[]): boolean {
  const q1 = readQualifier(trimmed, 0);
  if (q1.kind === 'invalid') return false;
  const a = canonicalOf(trimmed[q1.next]);
  if (a === null) return false;
  let p = q1.next + 1;
  if (p === trimmed.length) return true;
  p = skipWhitespace(trimmed, p);
  if (!isColon(trimmed[p])) return false;
  p = skipWhitespace(trimmed, p + 1);
  const q2 = readQualifier(trimmed, p);
  if (q2.kind === 'invalid') return false;
  if (q2.kind === 'sheet' && (q1.kind !== 'sheet' || q1.sheet !== q2.sheet)) return false;
  const b = canonicalOf(trimmed[q2.next]);
  return b !== null && a === b && q2.next + 1 === trimmed.length;
}

// The one name the tokens consist of, with an optional sheet qualifier, or null.
function singleNameUse(trimmed: readonly FormulaToken[]): NameUse | null {
  const q = readQualifier(trimmed, 0);
  if (q.kind === 'invalid') return null;
  const nameToken = trimmed[q.next];
  if (nameToken === undefined || nameToken.kind !== 'name' || q.next + 1 !== trimmed.length) return null;
  if (q.kind === 'none') return { name: nameToken.text };
  // The qualifier is read lower case for comparing; resolution compares by `toLowerCase()`.
  return { name: nameToken.text, sheet: q.sheet };
}

function pathKey(def: NameDefinition): string {
  return `${def.scope === null ? '' : `s:${def.scope.toLowerCase()}`}\u0000${def.name.toLowerCase()}`;
}

// Design step 5: follows a single name through single-name definitions to one cell reference.
function chainEndsInOneCell(
  start: NameUse,
  formulaSheet: string,
  defs: readonly NameDefinition[],
): boolean {
  const onPath = new Set<string>();
  let use = start;
  let from: string | null = formulaSheet;
  for (;;) {
    const def = resolveName(use, from, defs);
    if (def === undefined || !def.usable) return false;
    const key = pathKey(def);
    if (onPath.has(key)) return false; // a Circular_Chain: 9.15 covers it
    onPath.add(key);
    const tokens = trimWhitespace(tokenizeFormula(def.text));
    if (isOneCellReference(tokens)) return true;
    const next = singleNameUse(tokens);
    if (next === null) return false;
    use = next;
    from = def.scope;
  }
}

export function tableShape(
  slotText: string,
  formulaSheet: string,
  defs: readonly NameDefinition[],
): TableShape {
  const tokens = trimWhitespace(tokenizeFormula(slotText));
  // Step 2: an INDEX or OFFSET call anywhere in the argument.
  if (hasIndexOrOffsetCall(tokens)) return 'containsIndexOrOffset';
  // Step 4: a used name whose walk visits a definition with such a call. A circular walk is ignored.
  for (const expansion of expandNames(slotText, formulaSheet, defs, () => true)) {
    if (expansion.indexOrOffset && !expansion.circular) return 'containsIndexOrOffset';
  }
  // Step 3: a reference or range of one cell.
  if (isOneCellReference(tokens)) return 'oneCell';
  // Step 5: a name or chain of names that ends in one cell.
  const use = singleNameUse(tokens);
  if (use !== null && chainEndsInOneCell(use, formulaSheet, defs)) return 'oneCell';
  return 'other';
}

// True when a call gets the `oneCellLookup` reason (9.12): a VLOOKUP or HLOOKUP whose second
// argument slot is an expression and has a marked shape. Other arguments play no part.
export function isOneCellLookup(
  call: FormulaCall,
  formulaSheet: string,
  defs: readonly NameDefinition[],
): boolean {
  if (call.name !== 'VLOOKUP' && call.name !== 'HLOOKUP') return false;
  const table = call.args[1];
  if (table === undefined || table.kind !== 'expression') return false;
  return tableShape(table.text, formulaSheet, defs) !== 'other';
}
