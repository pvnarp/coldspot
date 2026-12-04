/**
 * Feature: guided-check-ui, Property 15: Off_By equals an independent computation
 * Validates: Requirements 13.4, 13.19
 *
 * Generator: `arbBrokenResult`, Broken results of each kind with doubles near each other and far
 * apart, and non-numeric results. Oracle: four short reference functions written in this file, which
 * do not import `offBy`. The value is at least 0 and equal to the reference, and absent for a result
 * whose values are not numbers. The shown text is checked by Properties 1 and 4, not here.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbBrokenResult } from '../../testing/arbBrokenResult';
import type { BrokenCase } from '../../testing/arbBrokenResult';
import { offBy } from './offBy';

// Four references, one for each kind. Each takes plain numbers.
function referenceUnchanged(reference: number, actual: number): number {
  return reference >= actual ? reference - actual : actual - reference;
}
function referencePair(outputAtFrom: number, actual: number): number {
  return outputAtFrom - actual;
}
function referenceBounds(lower: number, upper: number, actual: number): number | null {
  if (actual < lower) return lower - actual;
  if (actual > upper) return actual - upper;
  return null;
}
function referenceTotals(sum: number, total: number): number {
  return sum >= total ? sum - total : total - sum;
}

function reference(sample: BrokenCase): number | null {
  const broken = sample.result.broken;
  if (broken === undefined || broken.actual.kind !== 'number') return null;
  const actual = broken.actual.value;
  const expected = broken.expected;
  switch (sample.kind) {
    case 'unchanged':
      return expected.kind === 'observed' && expected.value.kind === 'number' ? referenceUnchanged(expected.value.value, actual) : null;
    case 'direction':
      return expected.kind === 'notBelow' ? referencePair(expected.value, actual) : null;
    case 'bounds':
      return expected.kind === 'between' ? referenceBounds(expected.lower, expected.upper, actual) : null;
    case 'totals':
      return expected.kind === 'sum' ? referenceTotals(expected.value, actual) : null;
  }
}

describe('Feature: guided-check-ui, Property 15: Off_By equals an independent computation', () => {
  it('is at least 0 and equals the reference for a numeric result, and is absent for the others', () => {
    fc.assert(
      fc.property(arbBrokenResult, (sample) => {
        const got = offBy(sample.rule, sample.result);
        const want = reference(sample);
        if (!sample.numeric) {
          expect(want).toBeNull();
          expect(got).toBeNull();
          return;
        }
        expect(want).not.toBeNull();
        expect(got).not.toBeNull();
        expect(got as number).toBeGreaterThanOrEqual(0);
        expect(got).toBe(want);
      }),
      { numRuns: 300 },
    );
  });

  it('is absent for a result that is not the current Broken result of the rule', () => {
    fc.assert(
      fc.property(arbBrokenResult, (sample) => {
        expect(offBy({ ...sample.rule, revision: sample.rule.revision + 1 }, sample.result)).toBeNull();
        expect(offBy(sample.rule, { ...sample.result, status: 'holds' })).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});
