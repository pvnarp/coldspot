import { tokenizeFormula } from './tokenize';
import type { FormulaToken } from './tokenize';

// External references (design, "Formula tokenizer and call extraction"; 12.4). In stored formula
// text a reference to another file is `[n]Sheet1!A1`, `'[n]My Sheet'!A1` or `[n]!Name`, where n is
// the 1-based link index. Returns the link indexes used, in order of first use, once each.
// Text inside strings is a single string token, so it is never read as a reference. A bracket of
// digits that is not followed by a sheet and `!` (for example `Table1[1]`) is not a reference.
const BRACKET_INDEX = /^\[(\d+)\]$/;
const QUOTED_INDEX = /^'\[(\d+)\]/;

function isBang(t: FormulaToken | undefined): boolean {
  return t !== undefined && t.kind === 'operator' && t.text === '!';
}

function linkIndex(match: RegExpExecArray | null): number | null {
  if (match === null) return null;
  const n = Number(match[1]);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export function findExternalLinkIndexes(text: string): number[] {
  const tokens = tokenizeFormula(text);
  const found: number[] = [];
  const add = (n: number | null): void => {
    if (n !== null && !found.includes(n)) found.push(n);
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === undefined) continue;
    if (t.kind === 'sheetName' && isBang(tokens[i + 1])) {
      add(linkIndex(QUOTED_INDEX.exec(t.text)));
    } else if (t.kind === 'bracket') {
      const next = tokens[i + 1];
      const after = tokens[i + 2];
      const sheetThenBang = next !== undefined && next.kind === 'name' && isBang(after);
      if (sheetThenBang || isBang(next)) add(linkIndex(BRACKET_INDEX.exec(t.text)));
    }
  }
  return found;
}
