import { tokenizeFormula } from './tokenize';

// External references (design, "Formula tokenizer and call extraction"; 12.4). In stored formula
// text a reference to another file is `[n]Sheet1!A1`, `'[n]My Sheet'!A1` or `[n]!Name`, where n is
// the 1-based link index. Returns the link indexes used, in order of first use, once each.
// Text inside strings is a single string token, so it is never read as a reference. A bracket of
// digits that is not followed by a sheet and `!` (for example `Table1[1]`) is not a reference.
//
// The sheet part is read from the formula text after the index, not from tokens, because an
// unquoted sheet name may be any run of letters, digits, `_` and `.` (`2025Q1`, `Q1_2025.v2`),
// which the tokenizer splits into a number and a name.
const BRACKET_INDEX = /^\[(\d+)\]$/;
const QUOTED_INDEX = /^'\[(\d+)\]/;

const NAME_RUN = String.raw`[\p{L}\p{M}\p{N}_.]+`;
const QUOTED_RUN = String.raw`'(?:[^']|'')*'`;
// After `[n]`: nothing, one unquoted sheet, or two unquoted sheets joined by `:` (a 3D range),
// then `!`. The second sheet may also be quoted (`[2]Jan:'Dec Plan'!B4`).
const BRACKET_SHEET_PART = new RegExp(
  `(?:${NAME_RUN}(?::(?:${NAME_RUN}|${QUOTED_RUN}))?)?!`,
  'uy',
);
// After a quoted `'[n]Sheet'`: `!` directly, or `:` and a second sheet, quoted or not, then `!`.
// Separately quoted 3D ranges (`'[2]Jan Plan':'Dec Plan'!B4`) are written this way by some tools.
const QUOTED_SHEET_PART = new RegExp(`(?::(?:${NAME_RUN}|${QUOTED_RUN}))?!`, 'uy');

function matchesAt(pattern: RegExp, text: string, index: number): boolean {
  pattern.lastIndex = index;
  return pattern.test(text);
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
    if (t.kind === 'sheetName') {
      const n = linkIndex(QUOTED_INDEX.exec(t.text));
      // An unclosed quoted name runs to the end of the text, so it has no `!` after it.
      if (n !== null && matchesAt(QUOTED_SHEET_PART, text, t.end)) add(n);
    } else if (t.kind === 'bracket') {
      // `Table1[1]` is a table reference, not a link: a link bracket does not follow a name.
      const prev = tokens[i - 1];
      if (prev !== undefined && prev.kind === 'name' && prev.end === t.start) continue;
      if (!BRACKET_INDEX.test(t.text)) continue;
      if (matchesAt(BRACKET_SHEET_PART, text, t.end)) add(linkIndex(BRACKET_INDEX.exec(t.text)));
    }
  }
  return found;
}
