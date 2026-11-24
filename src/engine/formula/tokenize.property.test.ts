import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbGeneratedFormula } from '../../testing/arbFormula';
import { findFunctionCalls } from './calls';
import { tokenizeFormula } from './tokenize';

// Run through Vitest in the container (headless session), not in the Kiro IDE.
describe('tokenizer and argument slots (property)', () => {
  // Feature: workbook-import-formula-runner, Property 3: Tokenizer is lossless and argument slots are correct
  it('Property 3: Tokenizer is lossless and argument slots are correct', () => {
    // Generated formulas: token texts rebuild the input and tokens tile it with no gap.
    fc.assert(
      fc.property(arbGeneratedFormula, (formula) => {
        const tokens = tokenizeFormula(formula.text);
        expect(tokens.map((t) => t.text).join('')).toBe(formula.text);
        let offset = 0;
        for (const t of tokens) {
          expect(t.start).toBe(offset);
          expect(formula.text.slice(t.start, t.end)).toBe(t.text);
          offset = t.end;
        }
        expect(offset).toBe(formula.text.length);
      }),
      { numRuns: 300 },
    );

    // Generated formulas: each generated call is found with the same name and slot list, in
    // start order. The expectation comes from the generator's structure, not from the tokenizer.
    fc.assert(
      fc.property(arbGeneratedFormula, (formula) => {
        const found = findFunctionCalls(tokenizeFormula(formula.text));
        expect(found.map((c) => ({ name: c.name, args: c.args }))).toEqual(formula.calls);
      }),
      { numRuns: 300 },
    );

    // Arbitrary text, including non-ASCII and unclosed quotes: still lossless and never throws.
    // fast-check's binary unit never makes a lone surrogate, so those are listed here.
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 60 }), (text) => {
        expect(
          tokenizeFormula(text)
            .map((t) => t.text)
            .join(''),
        ).toBe(text);
      }),
      { numRuns: 200 },
    );
    for (const text of [
      '\uD800',
      '\uDC00',
      '\uDC00\uD800',
      '"a\uD800b"',
      '"a\uDC00"',
      "'a\uD800b'!A1",
      'na\uD800me(1)',
      'na\uDC00me(1,2)',
      '\uD800(1)',
      '[a\uD800b]',
      'SUM(1,\uD800,2)',
    ]) {
      const tokens = tokenizeFormula(text);
      expect(tokens.map((t) => t.text).join('')).toBe(text);
      expect(tokens.length).toBeGreaterThan(0);
      let offset = 0;
      for (const t of tokens) {
        expect(t.start).toBe(offset);
        offset = t.end;
      }
      expect(offset).toBe(text.length);
      expect(() => findFunctionCalls(tokens)).not.toThrow();
    }
  });
});
