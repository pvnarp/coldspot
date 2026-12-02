/**
 * Feature: guided-check-ui, Property 10: Step_Track availability follows the state
 * Validates: Requirements 1.3, 1.4, 1.5, 1.6, 8.7
 *
 * Generator: as Property 8 (`arbWorkbookState`, `arbRulesState`, `arbNavState`). Oracle: the table
 * "The Step_Track" of the design rewritten below (Step 1 always available, Step 2 when a workbook
 * with a Formula_Cell is loaded, Step 3 when a Check runs or a rule has a result), the Screen to
 * Step map written in this file, and a deep equal of `WorkbookState` and `RulesState` before and
 * after a `stepChosen` event, which may touch `NavState` only. Asserts exactly one current Step,
 * equal to the Step of the Screen `screenFor` returns.
 *
 * Limits: no DOM is mounted. The generated states include combinations the real reducers cannot
 * reach, because `stepsFor` is total. Whether the Step_Track component shows an unavailable Step
 * with no button is a component test of task 5.2.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { WorkbookState } from '../../client/workbookState';
import type { RulesState } from '../../rules/state/rulesState';
import { arbNavState } from '../../testing/arbNav';
import { arbRulesState } from '../../testing/arbRulesState';
import { arbWorkbookState } from '../../testing/arbWorkbookState';
import { navReducer, screenFor } from './navState';
import { stepsFor } from './stepTrack';

const STEP_OF: Record<string, 1 | 2 | 3> = {
  landing: 1,
  loading: 1,
  file_problem: 1,
  say: 2,
  fix: 2,
  checking: 3,
  overview: 3,
  findings: 3,
  detail: 3,
  all_clear: 3,
};

function loadedWithFormula(work: WorkbookState): boolean {
  return (work.current?.summary.sheets ?? []).some((s) => s.formulaCellCount > 0);
}

function hasResult(rules: RulesState): boolean {
  return rules.rules.some((e) => e.result !== null);
}

describe('Feature: guided-check-ui, Property 10: Step_Track availability follows the state', () => {
  it('availability, one current Step and "done" follow the table', () => {
    fc.assert(
      fc.property(arbWorkbookState, arbRulesState, arbNavState, (work, rules, nav) => {
        const steps = stepsFor(work, rules, nav);
        expect(steps).toHaveLength(3);
        expect(steps.map((s) => s.step)).toEqual([1, 2, 3]);
        const running = rules.check !== null;

        expect(steps[0].available).toBe(true);
        expect(steps[1].available).toBe(loadedWithFormula(work));
        expect(steps[2].available).toBe(running || hasResult(rules));

        expect(steps[0].done).toBe(loadedWithFormula(work));
        expect(steps[1].done).toBe(rules.rules.length > 0 && (running || hasResult(rules)));
        expect(steps[2].done).toBe(false);

        const current = steps.filter((s) => s.current);
        expect(current).toHaveLength(1);
        expect(current[0]?.step).toBe(STEP_OF[screenFor(work, rules, nav)]);
      }),
      { numRuns: 500 },
    );
  });

  it('choosing an available Step changes no workbook state, no rule and no result', () => {
    fc.assert(
      fc.property(arbWorkbookState, arbRulesState, arbNavState, fc.constantFrom<1 | 2 | 3>(1, 2, 3), (work, rules, nav, step) => {
        const workBefore = structuredClone(work);
        const rulesBefore = structuredClone(rules);
        const info = stepsFor(work, rules, nav)[step - 1];
        fc.pre(info !== undefined && info.available);
        const next = navReducer(nav, { type: 'stepChosen', step });
        expect(work).toEqual(workBefore);
        expect(rules).toEqual(rulesBefore);
        expect(next.seenCheckEnd).toBe(nav.seenCheckEnd);
        expect(next.pendingOpen).toBe(nav.pendingOpen);
        expect(next.view.step).toBe(step);
      }),
      { numRuns: 300 },
    );
  });
});
