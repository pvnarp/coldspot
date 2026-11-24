import { tokenizeFormula } from './tokenize';

// Formula normalization (design, "Formula tokenizer and call extraction"). The file format adds
// `_xlfn.` and `_xlws.` before newer function names. The engine does not know them, so they are
// removed from function names only. Strings, quoted sheet names, brackets and everything else
// stay as written, and the case of the name is kept.
const FUTURE_PREFIX = /^(?:_xlfn\.|_xlws\.)+/i;

// `text` is the formula without the leading `=`. The result has no leading `=` either.
export function toEngineFormula(text: string): string {
  const tokens = tokenizeFormula(text);
  let out = '';
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === undefined) continue;
    const next = tokens[i + 1];
    const isCall = t.kind === 'name' && next !== undefined && next.kind === 'paren' && next.text === '(';
    if (isCall) {
      const stripped = t.text.replace(FUTURE_PREFIX, '');
      // A name that is only a prefix has no function name left, so it is not changed.
      out += stripped === '' ? t.text : stripped;
    } else {
      out += t.text;
    }
  }
  return out;
}
