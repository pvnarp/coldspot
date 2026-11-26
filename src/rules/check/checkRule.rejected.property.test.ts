/**
 * Feature: rules-check, Property 8: A rejected binding sends nothing
 * Validates: Requirements 4.17, 4.18, 4.19, 12.12, 12.14
 *
 * The oracle is the port's own request log. A rule whose binding fails sends no run at all, so the
 * log is empty (validation comes before the Baseline_Run). A valid rule whose port rejects the run
 * numbered k stops at once: the log holds exactly k requests, the status is Not_Run with that
 * rejection, and there is no break and no Holds.
 *
 * Limits: the port is a fake that answers every cell with the number 1, so the rule can reach a
 * rejection only at a run that a rule over that answer actually sends. When the chosen run is
 * beyond the last run the rule sends, no rejection fires and the test checks only that the result
 * is not a Not_Run with a rejection. The rules and the model come from the generators of
 * `src/testing/arbRules.ts`, with small budgets so each case stays fast.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { arbFaultyRule, arbRule } from '../../testing/arbRules';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps } from './context';

const RUNS = 200;
const one: CellResult = { kind: 'value', value: 1 };
const fn: SheetFunction = { rows: [], otherwise: [one] };

const arbConfig: fc.Arbitrary<CheckConfig> = fc.record({
  probeBudget: fc.integer({ min: 0, max: 30 }),
  narrowingCap: fc.integer({ min: 0, max: 20 }),
});

function depsFor(port: FakeScenarioPort, index: CellIndex, config: CheckConfig): CheckDeps {
  return {
    port,
    index,
    config,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
}

const ruleOf = (spec: RuleSpec): Rule => ({ id: 1, revision: 1, spec });

describe('Property 8: A rejected binding sends nothing', () => {
  it('a rule with a failed binding gives Not_Run with issues and sends no run', async () => {
    await fc.assert(
      fc.asyncProperty(arbFaultyRule, arbConfig, async ({ index, faulty, faults }, config) => {
        expect(faults.length).toBeGreaterThan(0);
        const port = new FakeScenarioPort({ fn });
        const result = await checkRule(depsFor(port, index, config), ruleOf(faulty));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
        expect(port.log).toHaveLength(0);
        expect(result.status).toBe('notRun');
        expect(result.scenariosTried).toBe(0);
        expect(result.notRun?.issues?.length).toBeGreaterThan(0);
        expect(result.broken).toBeUndefined();
        expect(result.cantTest).toBeUndefined();
      }),
      { numRuns: RUNS },
    );
  });

  it('a rejection at any run gives Not_Run, stops the rule at that run, and never gives a break or Holds', async () => {
    await fc.assert(
      fc.asyncProperty(arbRule, arbConfig, fc.integer({ min: 1, max: 40 }), async ({ index, spec }, config, runNo) => {
        const rejection = { code: 'no_workbook' } as const;
        const port = new FakeScenarioPort({ fn, rejectAt: { run: runNo, rejection } });
        const result = await checkRule(depsFor(port, index, config), ruleOf(spec));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

        // Validation comes before the Baseline_Run: the first request is the baseline.
        expect(port.log.length).toBeGreaterThan(0);
        expect(port.log[0]?.inputs).toEqual([]);

        if (port.log.length >= runNo) {
          expect(port.log).toHaveLength(runNo);
          expect(result.status).toBe('notRun');
          expect(result.notRun?.rejection).toEqual(rejection);
          expect(result.broken).toBeUndefined();
          expect(result.cantTest).toBeUndefined();
        } else {
          expect(result.notRun?.rejection).toBeUndefined();
        }
      }),
      { numRuns: RUNS },
    );
  });
});
