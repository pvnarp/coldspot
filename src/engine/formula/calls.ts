import type { FormulaToken } from './tokenize';

// Function calls with argument slots (design, "Formula tokenizer and call extraction").
export type ArgSlot =
  | { kind: 'empty' } // comma written, nothing between
  | { kind: 'expression'; text: string }; // trimmed source text of the argument

export interface FormulaCall {
  name: string; // upper case, _xlfn. and _xlws. removed
  args: ArgSlot[]; // omitted arguments are simply not in this list
  start: number; // offsets into the formula text
  end: number;
}

const FUTURE_PREFIX = /^(?:_xlfn\.|_xlws\.)+/i;
const FUNCTION_NAME_START = /^[\p{L}_\\]/u;
// An absolute cell address such as `$A$1` or `$A1`, which the grammar allows before `(` as a
// cell-function call, the same as `A1(2)`.
const ABSOLUTE_ADDRESS = /^\$?\p{L}+\$?\d+$/u;

export function normalizeFunctionName(raw: string): string {
  return raw.replace(FUTURE_PREFIX, '').toUpperCase();
}

// True when the token at `index` is a name written directly before an opening parenthesis.
function isCallAt(tokens: readonly FormulaToken[], index: number): boolean {
  const t = tokens[index];
  const open = tokens[index + 1];
  if (t === undefined || open === undefined) return false;
  return (
    t.kind === 'name' &&
    open.kind === 'paren' &&
    open.text === '(' &&
    (FUNCTION_NAME_START.test(t.text) || ABSOLUTE_ADDRESS.test(t.text)) &&
    normalizeFunctionName(t.text) !== ''
  );
}

// Index of the `)` that closes the `(` at `open`, or tokens.length when it is never closed.
// Commas inside braces (array constants) and inside nested parentheses do not split arguments.
function readCall(
  tokens: readonly FormulaToken[],
  open: number,
): { close: number; slots: ArgSlot[] } {
  const slots: ArgSlot[] = [];
  let depth = 1;
  let braces = 0;
  let argStart = open + 1;
  let sawComma = false;

  const finishSlot = (endExclusive: number): void => {
    const text = tokens
      .slice(argStart, endExclusive)
      .map((t) => t.text)
      .join('')
      .trim();
    slots.push(text === '' ? { kind: 'empty' } : { kind: 'expression', text });
  };

  let i = open + 1;
  for (; i < tokens.length; i += 1) {
    const t = tokens[i] as FormulaToken;
    if (t.kind === 'paren') {
      depth += t.text === '(' ? 1 : -1;
      if (depth === 0) break;
    } else if (t.kind === 'brace') {
      braces = Math.max(0, braces + (t.text === '{' ? 1 : -1));
    } else if (t.kind === 'comma' && depth === 1 && braces === 0) {
      finishSlot(i);
      sawComma = true;
      argStart = i + 1;
    }
  }
  // `F()` and `F( )` have zero slots. Any comma makes the last slot count, even when empty.
  const lastIsBlank = tokens.slice(argStart, i).every((t) => t.kind === 'whitespace');
  if (sawComma || !lastIsBlank) finishSlot(i);
  return { close: i, slots };
}

export function findFunctionCalls(tokens: readonly FormulaToken[]): FormulaCall[] {
  const calls: FormulaCall[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isCallAt(tokens, i)) continue;
    const nameToken = tokens[i] as FormulaToken;
    const { close, slots } = readCall(tokens, i + 1);
    const closeToken = tokens[close];
    calls.push({
      name: normalizeFunctionName(nameToken.text),
      args: slots,
      start: nameToken.start,
      end: closeToken === undefined ? (tokens[tokens.length - 1] as FormulaToken).end : closeToken.end,
    });
  }
  return calls;
}

// True for a call to INDEX or OFFSET at any depth (design, table shape check, step 2): a name
// token `INDEX` or `OFFSET` (upper-cased, `_xlfn.` and `_xlws.` removed) whose next token that is not
// whitespace is an opening parenthesis. This is looser than `findFunctionCalls`, which needs the
// parenthesis right after the name, because the shape check must also see `INDEX (A1:B5,1,0)`.
// Text inside strings, quoted sheet names and brackets is never a call (those are single
// tokens), and a name `Index` with no opening parenthesis after it is not a call.
export function hasIndexOrOffsetCall(tokens: readonly FormulaToken[]): boolean {
  return hasCallTo(tokens, INDEX_OR_OFFSET);
}

// True for a call to OFFSET at any depth, read the same way as `hasIndexOrOffsetCall` (owner
// decision "Sheet-scoped names with OFFSET", design `load` step 3).
export function hasOffsetCall(tokens: readonly FormulaToken[]): boolean {
  return hasCallTo(tokens, OFFSET_ONLY);
}

const INDEX_OR_OFFSET: ReadonlySet<string> = new Set(['INDEX', 'OFFSET']);
const OFFSET_ONLY: ReadonlySet<string> = new Set(['OFFSET']);

function hasCallTo(tokens: readonly FormulaToken[], names: ReadonlySet<string>): boolean {
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i] as FormulaToken;
    if (t.kind !== 'name') continue;
    if (!names.has(normalizeFunctionName(t.text))) continue;
    let j = i + 1;
    while (tokens[j]?.kind === 'whitespace') j += 1;
    const next = tokens[j];
    if (next !== undefined && next.kind === 'paren' && next.text === '(') return true;
  }
  return false;
}
