import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { tokenizeFormula } from '../engine/formula/tokenize';
import { arbGeneratedFormula } from './arbFormula';

// Supplementary generator check, no design property number. It confirms that arbGeneratedFormula
// reaches the cases Property 3 claims: zero-argument calls, empty interior and trailing slots,
// nested calls, every argument count, non-ASCII text, prefixed names and array constants.
describe('arbGeneratedFormula reach', () => {
  it('reaches the cases the tokenizer property needs', () => {
    const samples = fc.sample(arbGeneratedFormula, { numRuns: 1000, seed: 7 });
    const all = samples.flatMap((s) => s.calls);
    expect(all.some((c) => c.args.length === 0)).toBe(true);
    expect(all.some((c) => c.args.some((a, i) => a.kind === 'empty' && i < c.args.length - 1))).toBe(true);
    expect(all.some((c) => c.args[c.args.length - 1]?.kind === 'empty')).toBe(true);
    expect(samples.some((s) => s.calls.length >= 3)).toBe(true);
    expect(samples.some((s) => [...s.text].some((ch) => (ch.codePointAt(0) as number) > 127))).toBe(true);
    expect(
      samples.some((s) =>
        tokenizeFormula(s.text).some((t, i, ts) => {
          const open = ts[i + 1];
          return (
            t.kind === 'name' &&
            /^(?:_xlfn\.|_xlws\.)/i.test(t.text) &&
            open !== undefined &&
            open.kind === 'paren' &&
            open.text === '(' &&
            open.start === t.end
          );
        }),
      ),
    ).toBe(true);
    expect(samples.some((s) => tokenizeFormula(s.text).some((t) => t.kind === 'brace'))).toBe(true);
    for (let n = 1; n <= 6; n += 1) expect(all.some((c) => c.args.length === n)).toBe(true);
    const tokens = samples.map((s) => tokenizeFormula(s.text));
    const flat = tokens.flat();
    // Bare TRUE and FALSE in a mixed case, such as tRuE.
    // Bare TRUE and bare FALSE, each in a mixed case, such as tRuE and fAlSe.
    for (const word of ['true', 'false']) {
      expect(
        flat.some(
          (t) =>
            t.kind === 'name' &&
            t.text.toLowerCase() === word &&
            t.text !== t.text.toUpperCase() &&
            t.text !== t.text.toLowerCase(),
        ),
      ).toBe(true);
    }
    // A 3D external reference, with the sheet part unquoted or quoted.
    expect(samples.some((s) => /\[\d+\][A-Za-z0-9]+:[A-Za-z0-9]+!/.test(s.text))).toBe(true);
    expect(samples.some((s) => /'\[\d+\][^']*:[^']*'!/.test(s.text))).toBe(true);
    // A structured reference with an escaped bracket, as one bracket token.
    expect(flat.some((t) => t.kind === 'bracket' && t.text.includes("'["))).toBe(true);
    // A function name with a question mark, and an array constant whose rows all have one width.
    expect(all.some((c) => c.name.includes('?'))).toBe(true);
    for (const s of samples) {
      for (const t of tokenizeFormula(s.text)) {
        if (t.kind !== 'brace' || t.text !== '{') continue;
        const arr = /^\{([^{}]*)\}/.exec(s.text.slice(t.start));
        if (arr === null || /["']/.test(arr[1] as string)) continue;
        const widths = (arr[1] as string).split(';').map((r) => r.split(',').length);
        expect(new Set(widths).size).toBe(1);
      }
    }
    // A combining mark inside a function name.
    expect(all.some((c) => /\u0301/.test(c.name))).toBe(true);
    // INDEX or OFFSET, then whitespace, then an opening parenthesis (not a call).
    expect(
      tokens.some((ts) =>
        ts.some((t, i) => {
          const gap = ts[i + 1];
          const open = ts[i + 2];
          return (
            t.kind === 'name' &&
            /^(?:index|offset)$/i.test(t.text) &&
            gap !== undefined &&
            gap.kind === 'whitespace' &&
            open !== undefined &&
            open.kind === 'paren' &&
            open.text === '('
          );
        }),
      ),
    ).toBe(true);
  });
});
