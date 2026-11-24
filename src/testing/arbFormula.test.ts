import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbGeneratedFormula } from './arbFormula';

// Supplementary generator check, no design property number. It confirms that arbGeneratedFormula
// reaches the cases Property 3 claims: zero-argument calls, empty interior and trailing slots,
// nested calls, every argument count, non-ASCII text, prefixed names and array constants.
describe('arbGeneratedFormula reach', () => {
  it('reaches the cases the tokenizer property needs', () => {
    const samples = fc.sample(arbGeneratedFormula, { numRuns: 1000, seed: 7 });
    const all = samples.flatMap((s) => s.calls);
    expect(all.some((c) => c.args.length === 0)).toBe(true);
    for (let n = 1; n <= 5; n += 1) expect(all.some((c) => c.args.length === n)).toBe(true);
    expect(all.some((c) => c.args.some((a, i) => a.kind === 'empty' && i < c.args.length - 1))).toBe(true);
    expect(all.some((c) => c.args[c.args.length - 1]?.kind === 'empty')).toBe(true);
    expect(samples.some((s) => s.calls.length >= 3)).toBe(true);
    expect(samples.some((s) => [...s.text].some((ch) => (ch.codePointAt(0) as number) > 127))).toBe(true);
    expect(samples.some((s) => /_xlfn\.|_xlws\./i.test(s.text))).toBe(true);
    expect(samples.some((s) => s.text.includes('{'))).toBe(true);
    expect(samples.every((s) => s.calls.length >= 1)).toBe(true);
  });
});
