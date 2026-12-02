// When the figures of a Broken result are written as Precise_Text (spec 3, Requirement 11, criterion
// 8; design "Text forms", step 4). One decision for `detailView` and `whyLine`, so the Why_Line and
// the detail lines never disagree. Pure: no DOM or React.

import type { BrokenDetail } from '../types';
import { show } from './ruleView';

/** The number that the expected text is made from, or null when it holds no single number. */
export function expectedNumber(detail: BrokenDetail): number | null {
  const { expected } = detail;
  if (expected.kind === 'observed') return expected.value.kind === 'number' ? expected.value.value : null;
  if (expected.kind === 'notBelow' || expected.kind === 'sum') return expected.value;
  return null;
}

/** The bound a numeric actual of a `between` expectation falls outside of, or null. */
function violatedBound(detail: BrokenDetail): number | null {
  const { expected, actual } = detail;
  if (expected.kind !== 'between' || actual.kind !== 'number') return null;
  if (actual.value < expected.lower) return expected.lower;
  if (actual.value > expected.upper) return expected.upper;
  return null;
}

/**
 * True when two numbers that differ read the same, or when a nonzero Off_By reads as zero. Only
 * numeric figures can tie, so a text or error actual never does.
 */
export function needsPrecise(detail: BrokenDetail, offByValue: number | null, code: string | undefined, money: boolean): boolean {
  if (detail.actual.kind !== 'number') return false;
  const actual = detail.actual.value;
  const expected = expectedNumber(detail) ?? violatedBound(detail);
  if (expected !== null && expected !== actual && show(expected, code, money) === show(actual, code, money)) return true;
  return offByValue !== null && offByValue !== 0 && show(offByValue, code, money) === show(0, code, money);
}
