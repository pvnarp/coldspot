/**
 * Feature: rules-check, Property 15: Comparison follows the rules
 * Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 13.8
 *
 * The oracle is written here and imports nothing from the code under test except the functions
 * being tested. It states the rules directly: tolerance 0.000001 inclusive (a difference is a
 * break only when it is above the tolerance, compared as written), text and booleans exact, equal
 * error codes equal, different kinds unequal, an error or non-number output breaks Direction,
 * Bounds and Totals, an Unchanged Reference error with the same code does not break, an empty
 * Row_Cell counts 0, and the first non-number Row_Cell is named.
 *
 * Limits: numbers are small and finite, so the overflow retry of the Totals sum is not reached
 * here (it has its own unit tests). That a rule with a cannot-test result becomes Can't test is
 * checked in Property 23, not here; this file checks only that a cannot-test result never becomes
 * a value that a comparison could use.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import type { ErrorCode } from '../../model/findings';
import type { ExpectedValue, Observed, ResolvedCell } from '../types';
import { judgeBounds, judgeDirectionOutput, judgeDirectionPair, judgeTotals, judgeUnchanged } from './judge';
import type { Judgement } from './judge';
import { toObserved, valuesEqual } from './observed';

const TOL = 0.000001;
const RUNS = 200;

const ERROR_CODES: ErrorCode[] = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'];

const arbCode: fc.Arbitrary<ErrorCode> = fc.constantFrom(...ERROR_CODES);

// Values near each other: a base plus a step around the tolerance.
const arbBase: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }),
  fc.integer({ min: -1000000, max: 1000000 }).map((n) => n / 100),
);
const arbStep: fc.Arbitrary<number> = fc.constantFrom(
  0, TOL, -TOL, 0.9 * TOL, -0.9 * TOL, 1.1 * TOL, -1.1 * TOL, 0.5, -0.5, 10, -10,
);
const arbNear: fc.Arbitrary<number> = fc.tuple(arbBase, arbStep).map(([b, s]) => b + s);

const arbNumber: fc.Arbitrary<Observed> = arbNear.map((value) => ({ kind: 'number', value }));
const arbObserved: fc.Arbitrary<Observed> = fc.oneof(
  { weight: 4, arbitrary: arbNumber },
  fc.constantFrom('', 'a', 'A', 'abc').map((value): Observed => ({ kind: 'text', value })),
  fc.boolean().map((value): Observed => ({ kind: 'boolean', value })),
  fc.constant<Observed>({ kind: 'empty' }),
  arbCode.map((code): Observed => ({ kind: 'error', code })),
);

const cellAt = (i: number): ResolvedCell => ({ sheet: 'Sheet1', address: `B${i + 1}` });

function same(a: Judgement, b: Judgement): void {
  expect(a).toEqual(b);
}

// ---- Reference equality ----

function refEqual(a: Observed, b: Observed): boolean {
  if (a.kind === 'number' && b.kind === 'number') return Math.abs(a.value - b.value) <= TOL;
  if (a.kind === 'text' && b.kind === 'text') return a.value === b.value;
  if (a.kind === 'boolean' && b.kind === 'boolean') return a.value === b.value;
  if (a.kind === 'empty' && b.kind === 'empty') return true;
  if (a.kind === 'error' && b.kind === 'error') return a.code === b.code;
  return false;
}

describe('Feature: rules-check, Property 15: Comparison follows the rules', () => {
  it('valuesEqual agrees with the reference equality (9.1 to 9.4)', () => {
    fc.assert(
      fc.property(arbObserved, arbObserved, (a, b) => {
        expect(valuesEqual(a, b)).toBe(refEqual(a, b));
        expect(valuesEqual(b, a)).toBe(valuesEqual(a, b));
        expect(valuesEqual(a, a)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it('a cannot-test result never becomes an Observed value, and values map as stated (9.4)', () => {
    const arbResult: fc.Arbitrary<CellResult> = fc.oneof(
      fc.constant<CellResult>({ kind: 'cannotTest', reasons: [{ type: 'unparsable' }] }),
      arbCode.map((code): CellResult => ({ kind: 'error', code })),
      fc.oneof(
        fc.double({ noNaN: true, noDefaultInfinity: true }),
        fc.string(),
        fc.boolean(),
        fc.constant(null),
      ).map((value): CellResult => ({ kind: 'value', value })),
    );
    fc.assert(
      fc.property(arbResult, (r) => {
        const o = toObserved(r);
        if (r.kind === 'cannotTest') {
          expect(o).toBe('cannotTest');
          return;
        }
        expect(o).not.toBe('cannotTest');
        if (o === 'cannotTest') return;
        if (r.kind === 'error') expect(o).toEqual({ kind: 'error', code: r.code });
        else if (r.value === null) expect(o).toEqual({ kind: 'empty' });
        else if (typeof r.value === 'number') expect(o).toEqual({ kind: 'number', value: r.value });
        else if (typeof r.value === 'string') expect(o).toEqual({ kind: 'text', value: r.value });
        else expect(o).toEqual({ kind: 'boolean', value: r.value });
      }),
      { numRuns: RUNS },
    );
  });

  it('Direction: a pair breaks only above the tolerance, a non-number output always breaks (9.5, 9.9, 9.10)', () => {
    fc.assert(
      fc.property(arbNear, arbObserved, (lowerValue, atHigher) => {
        const atLower: Observed = { kind: 'number', value: lowerValue };
        const got = judgeDirectionPair(atLower, atHigher);
        if (atHigher.kind !== 'number') {
          same(got, { broken: true, expected: { kind: 'aNumber' }, actual: atHigher });
        } else if (lowerValue - atHigher.value > TOL) {
          same(got, { broken: true, expected: { kind: 'notBelow', value: lowerValue }, actual: atHigher });
        } else {
          same(got, { broken: false });
        }
        // The single output judge: only a number holds.
        const single = judgeDirectionOutput(atHigher);
        expect(single.broken).toBe(atHigher.kind !== 'number');
      }),
      { numRuns: RUNS },
    );
  });

  it('Bounds: breaks outside the limits by more than the tolerance, and for any non-number (9.6, 9.9)', () => {
    fc.assert(
      fc.property(arbBase, fc.nat({ max: 50 }), arbObserved, arbStep, (lower, width, output, step) => {
        const upper = lower + width;
        const out: Observed =
          output.kind === 'number' && step !== 0
            ? { kind: 'number', value: (step > 0 ? upper : lower) + step }
            : output;
        const expected: ExpectedValue = { kind: 'between', lower, upper };
        const got = judgeBounds(out, lower, upper);
        const breaks =
          out.kind !== 'number' || lower - out.value > TOL || out.value - upper > TOL;
        same(got, breaks ? { broken: true, expected, actual: out } : { broken: false });
      }),
      { numRuns: RUNS },
    );
  });

  it('Totals: sums in rule order with empty as 0, names the first non-number row, breaks on a non-number total (9.7, 9.9)', () => {
    fc.assert(
      fc.property(
        fc.array(arbObserved, { minLength: 1, maxLength: 6 }),
        arbObserved,
        arbStep,
        (rowValues, total, step) => {
          const rows = rowValues.map((value, i) => ({ cell: cellAt(i), value }));
          const firstBad = rows.findIndex((r) => r.value.kind !== 'number' && r.value.kind !== 'empty');
          let sum = 0;
          for (const r of rows) if (r.value.kind === 'number') sum += r.value.value;
          // Sometimes aim the total at the sum, so the tolerance edge is reached.
          const aimed: Observed =
            total.kind === 'number' ? { kind: 'number', value: sum + step } : total;
          const got = judgeTotals(rows, aimed);
          const bad = firstBad >= 0 ? rows[firstBad] : undefined;
          if (bad !== undefined) {
            same(got, {
              broken: true,
              expected: { kind: 'notCalculable', cell: bad.cell, got: bad.value },
              actual: aimed,
            });
          } else if (aimed.kind !== 'number' || Math.abs(aimed.value - sum) > TOL) {
            same(got, { broken: true, expected: { kind: 'sum', value: sum }, actual: aimed });
          } else {
            same(got, { broken: false });
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('Unchanged: breaks exactly when the values are unequal, and two errors with one code hold (9.8)', () => {
    fc.assert(
      fc.property(arbObserved, arbObserved, (changed, reference) => {
        const got = judgeUnchanged(changed, reference);
        if (refEqual(changed, reference)) same(got, { broken: false });
        else same(got, { broken: true, expected: { kind: 'observed', value: reference }, actual: changed });
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(arbCode, (code) => {
        expect(judgeUnchanged({ kind: 'error', code }, { kind: 'error', code }).broken).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});
