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

    // Arbitrary text, including non-ASCII, lone surrogates and unclosed quotes: still lossless
    // and never throws.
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
  });
});
