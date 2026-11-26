/**
 * Feature: rules-check, Property 21: Status precedence
 * Validates: Requirements 12.1, 12.6, 12.12, 12.13, 12.14
 *
 * The oracle is a precedence table written here (Not_Run, then Can't test, then Broken, then
 * Holds). A trace is a list of the facts a check can meet. A fold written in this file turns a
 * trace into the four flags of resolveStatus.
 *
 * Limits: this test does not run checkRule. It uses only resolveStatus and the folded flags, so
 * it shows the precedence of the function, not that checkRule raises each fact correctly.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RuleStatus } from '../types';
import { resolveStatus } from './status';

type Fact = 'bindingFailed' | 'rejection' | 'cannotTest' | 'break';
interface Flags {
  bindingFailed: boolean;
  rejected: boolean;
  cantTest: boolean;
  broken: boolean;
}

const RUNS = 200;
const arbFact: fc.Arbitrary<Fact> = fc.constantFrom('bindingFailed', 'rejection', 'cannotTest', 'break');
const arbTrace: fc.Arbitrary<Fact[]> = fc.array(arbFact, { maxLength: 12 });

function fold(trace: readonly Fact[]): Flags {
  const flags: Flags = { bindingFailed: false, rejected: false, cantTest: false, broken: false };
  for (const fact of trace) {
    if (fact === 'bindingFailed') flags.bindingFailed = true;
    else if (fact === 'rejection') flags.rejected = true;
    else if (fact === 'cannotTest') flags.cantTest = true;
    else flags.broken = true;
  }
  return flags;
}

// Oracle: the first status in the table whose fact was seen.
function oracle(trace: readonly Fact[]): RuleStatus {
  const table: ReadonlyArray<readonly [readonly Fact[], RuleStatus]> = [
    [['bindingFailed', 'rejection'], 'notRun'],
    [['cannotTest'], 'cantTest'],
    [['break'], 'broken'],
  ];
  for (const [facts, status] of table) {
    if (trace.some((f) => facts.includes(f))) return status;
  }
  return 'holds';
}

const STATUSES: readonly RuleStatus[] = ['notRun', 'cantTest', 'broken', 'holds'];

describe('Feature: rules-check, Property 21: Status precedence', () => {
  it('all 16 flag combinations match the precedence table', () => {
    const bools = [false, true] as const;
    let count = 0;
    for (const bindingFailed of bools) {
      for (const rejected of bools) {
        for (const cantTest of bools) {
          for (const broken of bools) {
            const trace: Fact[] = [];
            if (bindingFailed) trace.push('bindingFailed');
            if (rejected) trace.push('rejection');
            if (cantTest) trace.push('cannotTest');
            if (broken) trace.push('break');
            expect(resolveStatus({ bindingFailed, rejected, cantTest, broken })).toBe(oracle(trace));
            count += 1;
          }
        }
      }
    }
    expect(count).toBe(16);
  });

  it('a random trace gives the status of the precedence table', () => {
    fc.assert(
      fc.property(arbTrace, (trace) => {
        expect(resolveStatus(fold(trace))).toBe(oracle(trace));
      }),
      { numRuns: RUNS },
    );
  });

  it('a rejection outranks anything found before it', () => {
    fc.assert(
      fc.property(arbTrace, arbTrace, (before, after) => {
        expect(resolveStatus(fold([...before, 'rejection', ...after]))).toBe('notRun');
      }),
      { numRuns: RUNS },
    );
  });

  it('the order of the facts does not change the status', () => {
    fc.assert(
      fc.property(arbTrace, (trace) => {
        expect(resolveStatus(fold([...trace].reverse()))).toBe(resolveStatus(fold(trace)));
      }),
      { numRuns: RUNS },
    );
  });

  it('each rule has exactly one status, and a clean trace holds', () => {
    fc.assert(
      fc.property(arbTrace, (trace) => {
        const status = resolveStatus(fold(trace));
        expect(STATUSES.filter((s) => s === status)).toHaveLength(1);
        if (trace.length === 0) expect(status).toBe('holds');
      }),
      { numRuns: RUNS },
    );
  });
});
