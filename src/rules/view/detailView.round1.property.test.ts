/**
 * Feature: guided-check-ui, Property 4 (task 16.6, fix round 1): a nonzero gap is never written as zero
 * Validates: Requirements 11.8, 11.9
 *
 * Generator: a flagged Offsetting_Pair result whose expected figure is a whole number of cents plus
 * a part of a cent, and an actual figure from 0.0001 to 0.0099 above it. Oracle: written in the test,
 * the Off_By text never reads "$0.00" for a nonzero gap, and the expected and actual texts of the
 * detail and of the Why_Line are different. Limit: pure values, no engine. Shrinks to the smallest gap.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { noNumberFormats } from '../number/source';
import type { Rule, RuleResult } from '../types';
import { detailView } from './detailView';

const at = (address: string): { sheet: string; address: string } => ({ sheet: 'T', address });
const rule: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: at('M1'),
    base: { cell: at('B1') },
    refund: at('B2'),
    rebooking: at('B3'),
    money: true,
  },
};

describe('Feature: guided-check-ui, Property 4: Precise_Text tells apart what two decimals cannot (the gap)', () => {
  it('never writes a nonzero Off_By as $0.00 and never writes two different figures alike', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100000 }), fc.integer({ min: 1, max: 99 }), (cents, tenThousandths) => {
        const expected = cents / 100 + 0.0001;
        const actual = expected + tenThousandths / 10000;
        const result: RuleResult = {
          ruleId: 1,
          revision: 0,
          status: 'broken',
          scenariosTried: 1,
          broken: {
            cell: at('M1'),
            inputs: [],
            expected: { kind: 'observed', value: { kind: 'number', value: expected } },
            actual: { kind: 'number', value: actual },
          },
        };
        const v = detailView(rule, result, undefined, noNumberFormats);
        expect(v).not.toBeNull();
        expect(v?.offBy).not.toBe('$0.00');
        expect(v?.expected).not.toBe(v?.actual);
        expect(v?.why).toBe(`T!M1 was ${v?.expected} before the refund and ${v?.actual} after the refund and rebooking.`);
      }),
      { numRuns: 300 },
    );
  });
});
