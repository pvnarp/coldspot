/**
 * Feature: rules-check, Property 25: A Check is deterministic
 * Validates: Requirements 7.10, 19.1
 *
 * Generator: a list of 1 to 5 rules (`arbRule`, with the first rule's workbook as the workbook of
 * the Check and that rule's spec added again at the end, so some rules bind and most of the rest
 * may end Not_Run), a sheet function over the request slots (`arbSheetFunction`), a probe budget of
 * 0 to 30, a narrowing cap of 0 to 30, and an optional cannot-test run.
 *
 * Oracle: run the same Check twice on fresh doubles with the same fixed clock. The two runs must
 * give equal events (so equal Rule_Results, with statuses, Scenarios_Tried, Breaking_Inputs,
 * expected and actual values) and the same ordered request log, and the same end value.
 *
 * Limits: answers come from a function in a double port, not the real engine. The clock is fixed,
 * so timing-dependent behavior (the 100 ms yield) is not varied here.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbRule, arbSheetFunction } from '../../testing/arbRules';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { Rule } from '../types';
import { defaultCheckConfig } from '../types';
import type { CheckDeps, CheckEvent } from './context';
import { runCheck } from './runCheck';

const RUNS = 200;

describe('Property 25: A Check is deterministic', () => {
  it('running the same Check twice gives equal events and the same ordered request log', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbRule, { minLength: 1, maxLength: 5 }),
        arbSheetFunction,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.option(fc.integer({ min: 1, max: 40 }), { nil: undefined }),
        async (cases, fn, budget, cap, cannotTestAt) => {
          const first = cases[0];
          if (first === undefined) throw new Error('no rule case');
          const specs = [...cases.map((c) => c.spec), first.spec];
          const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: 1, spec }));

          const once = async (): Promise<{ end: string; events: CheckEvent[]; log: unknown[] }> => {
            const events: CheckEvent[] = [];
            const port = new FakeScenarioPort({ fn, cannotTestAt });
            const deps: CheckDeps = {
              port,
              index: first.index,
              config: { ...defaultCheckConfig, probeBudget: budget, narrowingCap: cap },
              clock: () => 0,
              yieldToPage: () => Promise.resolve(),
              untilNotLoading: () => Promise.resolve(),
              isLoading: () => false,
              isCurrent: () => true,
              isCheckCurrent: () => true,
              report: (e) => events.push(e),
              checkId: 1,
            };
            const end = await runCheck(deps, rules);
            return { end, events, log: port.log };
          };

          const a = await once();
          const b = await once();
          expect(b.end).toBe(a.end);
          expect(b.events).toEqual(a.events);
          expect(b.log).toEqual(a.log);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
