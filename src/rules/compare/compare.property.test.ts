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
 * Number pairs are often drawn one tolerance step apart, around zero, at large magnitudes and
 * at -0, and Totals rows include sums that overflow (PR #59 review round 1, blocking 1 and 2).
 * Limit: the overflow oracle uses integer rows only, so its exact sum is a bigint rounded once by
 * Number(), and a total that is not finite is not drawn. That a rule with a cannot-test result becomes Can't test is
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

// Every supported code (PR #59 review round 1, should fix 4).
const ERROR_CODES: ErrorCode[] = [
  '#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#SPILL!', '#ERROR!', '#CYCLE!',
];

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

// Two numbers one small step apart, so both sides of the tolerance are drawn: steps at, just
// below and just above it, at zero, near 1e16 where the double spacing is 2, and -0 against +0
// (PR #59 review round 1, blocking 1).
const arbPairBase: fc.Arbitrary<number> = fc.oneof(
  fc.constant(0),
  fc.constant(-0),
  arbBase,
  fc.constantFrom(1e16, -1e16, 1e10, 123456.789),
);
const arbPairStep: fc.Arbitrary<number> = fc.constantFrom(
  0, -0, TOL, -TOL, 9.999999999999997e-7, -9.999999999999997e-7, 1.0000000000000002e-6, -1.0000000000000002e-6, 2, -2,
);
const arbNumberPair: fc.Arbitrary<[Observed, Observed]> = fc
  .tuple(arbPairBase, arbPairStep, fc.boolean())
  .map(([base, step, flip]): [Observed, Observed] => {
    const a: Observed = { kind: 'number', value: base };
    const b: Observed = { kind: 'number', value: base + step };
    return flip ? [b, a] : [a, b];
  });

// Unlike values that look alike, paired on purpose (should fix 4).
const LOOKALIKES: readonly [Observed, Observed][] = [
  [{ kind: 'empty' }, { kind: 'text', value: '' }],
  [{ kind: 'text', value: 'a' }, { kind: 'text', value: 'A' }],
  [{ kind: 'empty' }, { kind: 'number', value: 0 }],
  [{ kind: 'number', value: 0 }, { kind: 'boolean', value: false }],
  [{ kind: 'number', value: 1 }, { kind: 'boolean', value: true }],
  [{ kind: 'text', value: '0' }, { kind: 'number', value: 0 }],
  [{ kind: 'error', code: '#N/A' }, { kind: 'text', value: '#N/A' }],
  [{ kind: 'error', code: '#SPILL!' }, { kind: 'error', code: '#ERROR!' }],
  [{ kind: 'error', code: '#NULL!' }, { kind: 'error', code: '#CYCLE!' }],
];
const arbLookalike: fc.Arbitrary<[Observed, Observed]> = fc
  .tuple(fc.constantFrom(...LOOKALIKES), fc.boolean())
  .map(([[a, b], flip]): [Observed, Observed] => (flip ? [b, a] : [a, b]));

const arbObserved: fc.Arbitrary<Observed> = fc.oneof(
  { weight: 4, arbitrary: arbNumber },
  fc.constantFrom('', 'a', 'A', 'abc').map((value): Observed => ({ kind: 'text', value })),
  fc.boolean().map((value): Observed => ({ kind: 'boolean', value })),
  fc.constant<Observed>({ kind: 'empty' }),
  arbCode.map((code): Observed => ({ kind: 'error', code })),
);

const arbPair: fc.Arbitrary<[Observed, Observed]> = fc.oneof(
  arbNumberPair,
  arbLookalike,
  fc.tuple(arbObserved, arbObserved),
);

// Row cells whose addresses are not in rule order, so a judge that sorts by address shows (PR #59
// review round 1, should fix 3).
const arbRowCells = (n: number): fc.Arbitrary<ResolvedCell[]> =>
  fc
    .shuffledSubarray(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'A9', 'C2'], { minLength: n, maxLength: n })
    .map((addresses) => addresses.map((address) => ({ sheet: 'Sheet1', address })));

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
      fc.property(arbPair, ([a, b]) => {
        expect(valuesEqual(a, b)).toBe(refEqual(a, b));
        expect(valuesEqual(b, a)).toBe(valuesEqual(a, b));
        expect(valuesEqual(a, a)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it('gives the known verdicts at the tolerance edge, at -0 and at 1e16 (9.1)', () => {
    // Verdicts worked by hand from the rule "equal when the difference as written is at most
    // 0.000001" (Decision R8), not from the code (PR #59 review round 1, blocking 1).
    const n = (value: number): Observed => ({ kind: 'number', value });
    const table: [number, number, boolean][] = [
      [0, 9.999999999999997e-7, true],
      [0, 0.000001, true],
      [0, 1.0000000000000002e-6, false],
      [-0, 0, true],
      [1e16, 1e16 + 2, false],
      [1e16, 1e16, true],
    ];
    for (const [a, b, equal] of table) {
      expect(valuesEqual(n(a), n(b))).toBe(equal);
      expect(valuesEqual(n(b), n(a))).toBe(equal);
      expect(judgeUnchanged(n(a), n(b)).broken).toBe(!equal);
    }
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
      fc.property(fc.oneof(arbNumberPair, fc.tuple(arbNumber, arbObserved)), ([lower, atHigher]) => {
        if (lower.kind !== 'number') return;
        const lowerValue = lower.value;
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
        fc.array(arbObserved, { minLength: 1, maxLength: 6 }).chain((values) => fc.tuple(fc.constant(values), arbRowCells(values.length))),
        arbObserved,
        arbStep,
        ([rowValues, cells], total, step) => {
          const rows = rowValues.map((value, i) => ({ cell: cells[i] as ResolvedCell, value }));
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
      fc.property(arbPair, ([changed, reference]) => {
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

  it('Totals: a sum that overflows in rule order is the exact sum rounded once; one that cancels stays in order (9.7)', () => {
    // Integer rows near the largest double. The in-order sum is the expected total when it is
    // finite; when it overflows with every row finite, the exact bigint sum rounded once is (PR #48
    // round 2, blocking 1; PR #59 review round 1, blocking 2).
    const M = Number.MAX_VALUE;
    const arbBig = fc.constantFrom(M, -M, 2 ** 1023, -(2 ** 1023), 1e308, -1e308, 1e16, -1e16, 1, -1, 0);
    // The total is aimed at the sum, or one double below it, or drawn on its own, so a judge that
    // accepts any total after the retry fails (PR #59 review round 2, blocking 1).
    const below = (x: number): number => {
      if (!Number.isFinite(x) || x === 0) return x - 1;
      const view = new DataView(new ArrayBuffer(8));
      view.setFloat64(0, x);
      const bits = view.getBigUint64(0);
      view.setBigUint64(0, x > 0 ? bits - 1n : bits + 1n);
      return view.getFloat64(0);
    };
    fc.assert(
      fc.property(
        fc.array(arbBig, { minLength: 1, maxLength: 6 }),
        fc.oneof(fc.constantFrom(0, TOL, 2 * TOL, -2 * TOL).map((step) => ({ step })), fc.constant({ step: 'below' as const }), arbBig.map((value) => ({ value }))),
        (values, aim) => {
          let inOrder = 0;
          for (const v of values) inOrder += v;
          // Past the largest double the exact sum rounds to Infinity, and a finite total then breaks.
          const expectedSum = Number.isFinite(inOrder) ? inOrder : Number(values.reduce((s, v) => s + BigInt(v), 0n));
          const rows = values.map((value, i) => ({ cell: { sheet: 'Sheet1', address: `B${String(i + 1)}` }, value: { kind: 'number', value } as Observed }));
          const totalValue =
            'value' in aim ? aim.value : aim.step === 'below' ? below(expectedSum) : expectedSum + aim.step;
          fc.pre(Number.isFinite(totalValue));
          const total: Observed = { kind: 'number', value: totalValue };
          const got = judgeTotals(rows, total);
          if (Math.abs(total.value - expectedSum) <= TOL) same(got, { broken: false });
          else same(got, { broken: true, expected: { kind: 'sum', value: expectedSum }, actual: total });
        },
      ),
      { numRuns: RUNS },
    );
    expect(judgeTotals([M, M, -M].map((value, i) => ({ cell: { sheet: 'S', address: `A${String(i + 1)}` }, value: { kind: 'number', value } as Observed })), { kind: 'number', value: 0 })).toEqual({
      broken: true,
      expected: { kind: 'sum', value: M },
      actual: { kind: 'number', value: 0 },
    });
    // The two named cases.
    expect(judgeTotals([M, M, 1, -M, -M].map((value, i) => ({ cell: { sheet: 'S', address: `A${String(i + 1)}` }, value: { kind: 'number', value } as Observed })), { kind: 'number', value: 1 }).broken).toBe(false);
    expect(judgeTotals([1e16, 1, -1e16].map((value, i) => ({ cell: { sheet: 'S', address: `A${String(i + 1)}` }, value: { kind: 'number', value } as Observed })), { kind: 'number', value: 0 }).broken).toBe(false);
  });
});
