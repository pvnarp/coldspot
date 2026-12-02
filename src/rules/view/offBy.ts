// Off_By (spec 3, Requirement 13, criterion 4 and 19). The distance between the expected and the
// actual figure of a Broken result, worked out from the full-precision values and written later
// (Requirement 11, criterion 4). Pure: no DOM or React.

import type { Rule, RuleResult } from '../types';

/**
 * The Off_By of a current Broken result, or null when there is none: the actual value is not a
 * number, or the expected value is not a number ("a number", "not calculable", a text Reference),
 * or no bound of a Bounds_Rule is broken. The number is at least 0.
 */
export function offBy(rule: Rule, result: RuleResult | null): number | null {
  if (result === null || result.ruleId !== rule.id || result.revision !== rule.revision) return null;
  if (result.status !== 'broken' || result.broken === undefined) return null;
  const { expected, actual } = result.broken;
  if (actual.kind !== 'number' || !Number.isFinite(actual.value)) return null;
  const value = actual.value;
  switch (expected.kind) {
    case 'observed':
      // Unchanged_Rule: the absolute difference from the Reference.
      return expected.value.kind === 'number' && Number.isFinite(expected.value.value)
        ? Math.abs(value - expected.value.value)
        : null;
    case 'notBelow':
      // Breaking_Pair: the output at the from value minus the actual value.
      return Number.isFinite(expected.value) ? expected.value - value : null;
    case 'between':
      if (value < expected.lower) return expected.lower - value;
      if (value > expected.upper) return value - expected.upper;
      return null;
    case 'sum':
      return Number.isFinite(expected.value) ? Math.abs(value - expected.value) : null;
    case 'aNumber':
    case 'notCalculable':
      return null;
  }
}
