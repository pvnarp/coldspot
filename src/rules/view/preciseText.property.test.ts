/**
 * Feature: guided-check-ui, Property 4: Precise_Text tells apart what two decimals cannot
 * Validates: Requirements 11.8, 11.9
 *
 * Generator: pairs of doubles within one cent of each other, exact ties at the third decimal, and
 * steps such as 0.001 and 0.0001. Oracle: `Number` of the text with the commas and "$" removed equals
 * the number, two distinct numbers give distinct texts, `detailView` of a flagged rule whose expected
 * and actual Money_Numbers collide writes the expected, actual and Off_By figures with
 * `preciseText(n, true)`, and every Probe_Range number is `preciseText(n)` with no "$". Shrinks to the
 * closest pair.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { moneyNumber } from '../number/money';
import { preciseText } from '../number/precise';
import { noNumberFormats } from '../number/source';
import type { ResolvedBinding, Rule, RuleResult, RuleSpec } from '../types';
import { detailView } from './detailView';

const strip = (text: string): string => text.replace(/[,$]/g, '');

const arbNear: fc.Arbitrary<[number, number]> = fc.oneof(
  // Within one cent of each other.
  fc
    .tuple(fc.integer({ min: -1_000_000_00, max: 1_000_000_00 }), fc.integer({ min: 1, max: 9 }), fc.integer({ min: 0, max: 9 }))
    .map(([cents, a, b]): [number, number] => [cents / 100, cents / 100 + (a * 10 + b) / 10_000]),
  // Exact ties at the third decimal: thousandths that two decimals round to the same cent.
  fc.integer({ min: 0, max: 99_999 }).map((n): [number, number] => [n / 1000, n / 1000 + 0.001]),
  // Any two doubles.
  fc.tuple(fc.double({ noNaN: true, noDefaultInfinity: true }), fc.double({ noNaN: true, noDefaultInfinity: true })),
);

const arbStep: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0.001, 0.0001, 0.01, 0.5, 1, 1000),
  fc.integer({ min: 1, max: 9999 }).map((n) => n / 10_000),
);

describe('Feature: guided-check-ui, Property 4: Precise_Text tells apart what two decimals cannot', () => {
  it('reads back as the number it was written from', () => {
    fc.assert(
      fc.property(arbNear, fc.boolean(), ([a, b], money) => {
        for (const n of [a, b]) {
          // preciseText(-0) is "0" by design, as formatPlainNumber and moneyNumber write it, so a
          // negative zero reads back as 0. Spec 3 (Requirement 11, criteria 8 and 9) does not say
          // how a money-form -0 reads, so no money case for it is asserted here.
          expect(Number(strip(preciseText(n, money)))).toBe(Object.is(n, -0) ? 0 : n);
          expect(preciseText(n, money).includes('$')).toBe(money);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('gives distinct texts for distinct numbers', () => {
    fc.assert(
      fc.property(arbNear, fc.boolean(), ([a, b], money) => {
        fc.pre(a !== b);
        expect(preciseText(a, money)).not.toBe(preciseText(b, money));
      }),
      { numRuns: 300 },
    );
  });

  it('writes a step of 0.001 or 0.0001 as itself, never as 0.00', () => {
    fc.assert(
      fc.property(arbStep, (step) => {
        expect(Number(strip(preciseText(step)))).toBe(step);
        expect(preciseText(step)).not.toBe('0.00');
        expect(preciseText(step)).not.toContain('$');
      }),
      { numRuns: 100 },
    );
    expect(preciseText(0.001)).toBe('0.001');
    expect(preciseText(0.0001)).toBe('0.0001');
  });

  // Negative zero is written as "0", as formatPlainNumber and moneyNumber write it.
  it('writes negative zero as 0', () => {
    expect(preciseText(-0)).toBe('0');
  });

  const spec: RuleSpec = {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: { sheet: 'T', address: 'M21' },
    base: { cell: { sheet: 'T', address: 'B19' } },
    refund: { sheet: 'T', address: 'B20' },
    rebooking: { sheet: 'T', address: 'B21' },
    money: true,
  };
  const rule: Rule = { id: 1, revision: 0, spec };

  it('writes expected, actual and Off_By as Precise_Text with "$" when two Money_Numbers collide', () => {
    fc.assert(
      fc.property(arbNear, ([expected, actual]) => {
        fc.pre(Number.isFinite(Math.abs(expected - actual)));
        fc.pre(expected !== actual && moneyNumber(expected) === moneyNumber(actual));
        const result: RuleResult = {
          ruleId: 1,
          revision: 0,
          status: 'broken',
          scenariosTried: 5,
          broken: {
            cell: { sheet: 'T', address: 'M21' },
            inputs: [{ cell: { sheet: 'T', address: 'B19' }, value: 1 }],
            expected: { kind: 'observed', value: { kind: 'number', value: expected } },
            actual: { kind: 'number', value: actual },
          },
        };
        const view = detailView(rule, result, undefined, noNumberFormats);
        expect(view).not.toBeNull();
        expect(view?.expected).toBe(preciseText(expected, true));
        expect(view?.actual).toBe(preciseText(actual, true));
        expect(view?.offBy).toBe(preciseText(Math.abs(actual - expected), true));
        expect(view?.expected).not.toBe(view?.actual);
      }),
      { numRuns: 300 },
    );
  });

  it('writes every Probe_Range number of the Tried_Strip as Precise_Text with no "$"', () => {
    fc.assert(
      fc.property(arbStep, fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 1, max: 1000 }), (step, min, span) => {
        const probe = { min, max: min + span, resolution: step };
        const binding: ResolvedBinding = {
          kind: 'offsetting',
          watched: { sheet: 'T', address: 'M21' },
          base: { cell: { sheet: 'T', address: 'B19' }, load: 1, probe },
          refund: { sheet: 'T', address: 'B20' },
          rebooking: { sheet: 'T', address: 'B21' },
          refundLoad: 0,
          rebookingLoad: 0,
          refundAmount: probe,
        };
        const result: RuleResult = {
          ruleId: 1,
          revision: 0,
          status: 'broken',
          scenariosTried: 5,
          broken: {
            cell: { sheet: 'T', address: 'M21' },
            inputs: [],
            expected: { kind: 'observed', value: { kind: 'number', value: 1 } },
            actual: { kind: 'number', value: 2 },
          },
        };
        const view = detailView(rule, result, binding, noNumberFormats);
        const want = `from ${preciseText(probe.min)} to ${preciseText(probe.max)} in steps of ${preciseText(step)}`;
        expect(view?.tried.lines).toEqual([`T!B19: ${want}`, `Refund amounts: ${want}`]);
        for (const line of view?.tried.lines ?? []) expect(line).not.toContain('$');
      }),
      { numRuns: 100 },
    );
  });
});
