/**
 * Unit tests for status resolution (Requirement 12, criteria 1, 6, 12, 13 and 14).
 * The expected table is written here and does not use the code under test.
 */
import { describe, expect, it } from 'vitest';
import type { RuleStatus } from '../types';
import { resolveStatus } from './status';

function expected(
  bindingFailed: boolean,
  rejected: boolean,
  cantTest: boolean,
  broken: boolean,
): RuleStatus {
  const table: ReadonlyArray<readonly [boolean, RuleStatus]> = [
    [bindingFailed, 'notRun'],
    [rejected, 'notRun'],
    [cantTest, 'cantTest'],
    [broken, 'broken'],
  ];
  for (const [fact, status] of table) {
    if (fact) return status;
  }
  return 'holds';
}

describe('resolveStatus', () => {
  const bools = [false, true] as const;
  for (const bindingFailed of bools) {
    for (const rejected of bools) {
      for (const cantTest of bools) {
        for (const broken of bools) {
          const want = expected(bindingFailed, rejected, cantTest, broken);
          it(`bindingFailed=${bindingFailed} rejected=${rejected} cantTest=${cantTest} broken=${broken} gives ${want}`, () => {
            expect(resolveStatus({ bindingFailed, rejected, cantTest, broken })).toBe(want);
          });
        }
      }
    }
  }

  it('covers all 16 combinations', () => {
    let count = 0;
    for (const a of bools) for (const b of bools) for (const c of bools) for (const d of bools) {
      resolveStatus({ bindingFailed: a, rejected: b, cantTest: c, broken: d });
      count += 1;
    }
    expect(count).toBe(16);
  });
});
