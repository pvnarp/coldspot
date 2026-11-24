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
      // `Table1[1]` is a table reference, not a link: a link bracket does not follow a name.
      const prev = tokens[i - 1];
      if (prev !== undefined && prev.kind === 'name' && prev.end === t.start) continue;
      if (!BRACKET_INDEX.test(t.text)) continue;
      // The sheet part is nothing (`[n]!Name`), or one sheet, or a 3D range of two sheets.
      // Sheet names may start with a digit, so a number token counts as part of the name.
      let j = i + 1;
      const isSheetPart = (k: number): boolean => {
        const s = tokens[k];
        return s !== undefined && (s.kind === 'name' || s.kind === 'number');
      };
      if (isSheetPart(j)) {
        j += 1;
        const colon = tokens[j];
        if (colon !== undefined && colon.kind === 'operator' && colon.text === ':' && isSheetPart(j + 1)) {
          j += 2;
        }
      }
      if (isBang(tokens[j])) add(linkIndex(BRACKET_INDEX.exec(t.text)));
    }
  }
  return found;
}
