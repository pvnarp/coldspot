// Judging functions (task 13.2, Requirement 9, criteria 5 to 10).
//
// Each function takes already observed values (a cannot-test result never reaches this module,
// see `toObserved`) and says whether a scenario breaks the rule. A break carries the expected
// value and the actual value for the Broken result.

import type { ExpectedValue, Observed, ResolvedCell } from '../types';
import { EQUALITY_TOLERANCE } from '../types';
import { valuesEqual } from './observed';

/** The outcome of judging one scenario (or one pair of values). */
export type Judgement =
  | { broken: false }
  | { broken: true; expected: ExpectedValue; actual: Observed };

const HOLDS: Judgement = { broken: false };

/**
 * Direction pair (Requirement 9, criteria 5, 9 and 10). `atLower` is the output at the lower input
 * value and `atHigher` the output at the higher one. The pair breaks when `atHigher` is below
 * `atLower` by more than the tolerance. When the output at `atHigher` is an error, text, a
 * boolean or empty, it breaks with that value as the actual value, and the expected value is
 * "a number". When only `atLower` is not a number, no pair can be judged, so the pair holds.
 */
export function judgeDirectionPair(atLower: Observed, atHigher: Observed): Judgement {
  if (atHigher.kind !== 'number') {
    return { broken: true, expected: { kind: 'aNumber' }, actual: atHigher };
  }
  if (atLower.kind !== 'number') return HOLDS;
  if (atHigher.value < atLower.value - EQUALITY_TOLERANCE) {
    return {
      broken: true,
      expected: { kind: 'notBelow', value: atLower.value },
      actual: atHigher,
    };
  }
  return HOLDS;
}

/** Bounds (Requirement 9, criteria 6, 9 and 10), inclusive with the tolerance. */
export function judgeBounds(output: Observed, lower: number, upper: number): Judgement {
  const expected: ExpectedValue = { kind: 'between', lower, upper };
  if (output.kind !== 'number') return { broken: true, expected, actual: output };
  if (output.value < lower - EQUALITY_TOLERANCE || output.value > upper + EQUALITY_TOLERANCE) {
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
  let sum = 0;
  for (const row of rows) {
    const v = row.value;
    if (v.kind === 'number') sum += v.value;
    else if (v.kind === 'empty') continue;
    else {
      return {
        broken: true,
        expected: { kind: 'notCalculable', cell: row.cell, got: v },
        actual: total,
      };
    }
  }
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
