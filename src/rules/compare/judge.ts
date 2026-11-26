// Judging functions (task 13.2, Requirement 9, criteria 5 to 10).
//
// Each function takes already observed values (a cannot-test result never reaches this module,
// see `toObserved`) and says whether a scenario breaks the rule. A break carries the expected
// value and the actual value for the Broken result.

import type { ExpectedValue, Observed, ResolvedCell } from '../types';
import { exactOf, fromExact } from './exact';
import { EQUALITY_TOLERANCE } from '../types';
import { valuesEqual } from './observed';

/** The outcome of judging one scenario (or one pair of values). */
export type Judgement =
  | { broken: false }
  | { broken: true; expected: ExpectedValue; actual: Observed };

const HOLDS: Judgement = { broken: false };

/**
 * One Direction output (Requirement 9, criteria 9 and 10): an error, text, a boolean or empty
 * breaks the rule in that scenario, with that value as the actual value and "a number" expected.
 * Each probed output is judged with this before any pair (PR #48 review round 1, should fix 1).
 */
export function judgeDirectionOutput(output: Observed): Judgement {
  if (output.kind === 'number') return HOLDS;
  return { broken: true, expected: { kind: 'aNumber' }, actual: output };
}

/**
 * Direction pair (Requirement 9, criteria 5, 9 and 10). `atLower` is the output at the lower input
 * value and `atHigher` the output at the higher one. The pair breaks when `atLower - atHigher` is
 * above the tolerance (design Decision R8). The difference is taken as written: subtracting the
 * tolerance from `atLower` first can round it away at large magnitudes (PR #48 review round 1,
 * blocking 1). When the output at `atHigher` is not a number, it breaks as `judgeDirectionOutput`
 * says. A lower output that is not a number breaks its own scenario, not this pair, so it throws:
 * the caller judges it with `judgeDirectionOutput` first.
 */
export function judgeDirectionPair(atLower: Observed, atHigher: Observed): Judgement {
  // The precondition is checked first, so two non-number outputs also throw (PR #48 review round
  // 2, should fix 3).
  if (atLower.kind !== 'number') {
    throw new RangeError('The lower output is not a number: judge it with judgeDirectionOutput');
  }
  if (atHigher.kind !== 'number') return judgeDirectionOutput(atHigher);
  if (atLower.value - atHigher.value > EQUALITY_TOLERANCE) {
    return {
      broken: true,
      expected: { kind: 'notBelow', value: atLower.value },
      actual: atHigher,
    };
  }
  return HOLDS;
}

/**
 * Bounds (Requirement 9, criteria 6, 9 and 10), inclusive with the tolerance. It breaks when the
 * output is below the lower value, or above the upper value, by more than the tolerance, so the
 * difference is compared, not a shifted limit, which can round the tolerance away at large
 * magnitudes (PR #48 review round 1, blocking 1).
 */
export function judgeBounds(output: Observed, lower: number, upper: number): Judgement {
  const expected: ExpectedValue = { kind: 'between', lower, upper };
  if (output.kind !== 'number') return { broken: true, expected, actual: output };
  if (lower - output.value > EQUALITY_TOLERANCE || output.value - upper > EQUALITY_TOLERANCE) {
    return { broken: true, expected, actual: output };
  }
  return HOLDS;
}

/**
 * Totals (Requirement 9, criteria 7, 9 and 10). `rows` are the Row_Cells in rule order. An empty
 * Row_Cell counts 0. The first Row_Cell that is an error, text or a boolean makes the scenario
 * break, with that cell named in the expected value, and the Total_Cell value is the actual value.
 * A Total_Cell that is not a number also breaks.
 */
export function judgeTotals(
  rows: readonly { cell: ResolvedCell; value: Observed }[],
  total: Observed,
): Judgement {
  const values: number[] = [];
  for (const row of rows) {
    const v = row.value;
    if (v.kind === 'number') values.push(v.value);
    else if (v.kind === 'empty') continue;
    else {
      return {
        broken: true,
        expected: { kind: 'notCalculable', cell: row.cell, got: v },
        actual: total,
      };
    }
  }
  const sum = sumOf(values);
  const expected: ExpectedValue = { kind: 'sum', value: sum };
  if (total.kind !== 'number') return { broken: true, expected, actual: total };
  if (Math.abs(total.value - sum) > EQUALITY_TOLERANCE) {
    return { broken: true, expected, actual: total };
  }
  return HOLDS;
}

/**
 * Unchanged (Requirement 9, criteria 8 and 9). The changed output must equal the Reference under
 * `valuesEqual`, so two errors with the same code are equal and an error against a different
 * value breaks.
 */
export function judgeUnchanged(changed: Observed, reference: Observed): Judgement {
  if (valuesEqual(changed, reference)) return HOLDS;
  return {
    broken: true,
    expected: { kind: 'observed', value: reference },
    actual: changed,
  };
}

/**
 * The sum of the values in rule order, as a spreadsheet adds them (Requirement 9, criterion 7).
 * When that running sum overflows although every value is finite, the exact sum is rounded once
 * instead, so finite rows whose sum is a double never give an infinite expected total (PR #48
 * review round 1, should fix 3). Round 2 (blocking 1) found that summing scaled values again could
 * still overflow or lose a small row, so the retry is exact.
 */
function sumOf(values: readonly number[]): number {
  let sum = 0;
  for (const v of values) sum += v;
  if (Number.isFinite(sum) || !values.every(Number.isFinite)) return sum;
  let exact = 0n;
  for (const v of values) exact += exactOf(v);
  return fromExact(exact);
}
