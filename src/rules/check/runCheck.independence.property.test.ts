/**
 * Feature: rules-check, Property 26: Rule order and other rules do not matter
 * Validates: Requirements 6.3, 6.9, 19.2
 *
 * Generator: a list of 1 to 6 rules (`arbRule`, with the first rule's workbook as the workbook of
 * the Check and that rule's spec added again at the end, so some rules bind and the rest may end
 * Not_Run), a sheet function over the request slots (`arbSheetFunction`), a probe budget of 0 to 30
 * and a narrowing cap of 0 to 30. A second list is a random permutation of a random non-empty
 * subset of the first (`fc.shuffledSubarray`). Rule ids and revisions travel with the rules.
 *
 * Oracle: run the full list, then the permuted subset, on fresh doubles. The Rule_Result of every
 * rule in the subset must equal its Rule_Result in the full run (a map keyed by rule id). In each
 * run, every rule gets exactly one `ruleStarted` and one `ruleChecked` in list order, whatever the
 * status of the rules before it, so a Not_Run, Can't test or Broken rule never stops the next.
 *
 * Limits: answers come from a function in a double port, not the real engine, and the port has no
 * injected rejection or cannot-test run, since a run counter that spans the Check would depend on
 * the order by design. The clock is fixed.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbRule, arbSheetFunction } from '../../testing/arbRules';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { CellIndex } from '../cellIndex';
import type { Rule, RuleResult } from '../types';
import { defaultCheckConfig } from '../types';
import type { CheckDeps, CheckEnd, CheckEvent } from './context';
import { runCheck } from './runCheck';

const RUNS = 200;

interface Outcome {
  readonly end: CheckEnd;
  readonly results: Map<number, RuleResult>;
  readonly started: number[];
  readonly checked: number[];
}

async function check(
  rules: readonly Rule[],
  index: CellIndex,
  fn: SheetFunction,
  budget: number,
  cap: number,
): Promise<Outcome> {
  const events: CheckEvent[] = [];
  const deps: CheckDeps = {
    port: new FakeScenarioPort({ fn }),
    index,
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
  const results = new Map<number, RuleResult>();
  const started: number[] = [];
  const checked: number[] = [];
  for (const e of events) {
    if (e.type === 'ruleStarted') started.push(e.id);
    if (e.type === 'ruleChecked') {
      checked.push(e.id);
      results.set(e.id, e.result);
    }
  }
  return { end, results, started, checked };
}

describe('Property 26: Rule order and other rules do not matter', () => {
  it('each rule gets the same Rule_Result in any order and beside any other rules', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc
          .array(arbRule, { minLength: 1, maxLength: 6 })
          .chain((cases) =>
            fc.tuple(
              fc.constant(cases),
              fc.shuffledSubarray(
                cases.map((_, i) => i),
                { minLength: 1 },
              ),
            ),
          ),
        arbSheetFunction,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ([cases, picks], fn, budget, cap) => {
          const first = cases[0];
          if (first === undefined) throw new Error('no rule case');
          const specs = [...cases.map((c) => c.spec), first.spec];
          const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: 1, spec }));
          const picked: Rule[] = [];
          for (const i of picks) {
            const rule = rules[i];
            if (rule !== undefined) picked.push(rule);
          }

          const full = await check(rules, first.index, fn, budget, cap);
          const part = await check(picked, first.index, fn, budget, cap);

          // No rule stops the next: every rule is started and checked, in list order.
          expect(full.end).toBe('finished');
          expect(part.end).toBe('finished');
          expect(full.started).toEqual(rules.map((r) => r.id));
          expect(full.checked).toEqual(rules.map((r) => r.id));
          expect(part.started).toEqual(picked.map((r) => r.id));
          expect(part.checked).toEqual(picked.map((r) => r.id));

          // Same result per rule, whatever the order and the other rules.
          for (const rule of picked) {
            expect(part.results.get(rule.id)).toEqual(full.results.get(rule.id));
          }
        },
      ),
      { numRuns: RUNS },
    );
  });
});
