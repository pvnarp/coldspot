/**
 * Feature: guided-check-ui, Property 9: The Overview follows every ended Check
 * Validates: Requirements 5.4, 5.8, 8.6, 10.17
 *
 * Generator, first property: sequences of 1 to 40 `NavEvent`s from `arbNavEvent`, with check ids in
 * 1 to 4 so they repeat. Oracle: `model` below, a reducer written in this file that tracks the last
 * seen id and the view. After every event the reducer's state must equal the model's. After a
 * `checkEnded` the Screen, with a loaded workbook, must be the Overview, the All_Clear_State, or
 * the Checking_Screen when a newer Check is running. A repeat of the last seen id changes nothing.
 *
 * Generator, replacement property: a start `NavState`, a prefix of `NavEvent`s, then a workbook
 * replacement while a Check runs. The replacement is made with the real `rulesReducer`
 * (`workbookChanged` with a new key), which sets `check` to null. The oracle `raisesCheckEnded`
 * writes the design's "Overview first" rule: the page raises `checkEnded` only when a Check ended
 * and the workbook key is the one the Check started with (design, "Overview first"). The test
 * asserts that the workbook is replaced, the running Check is dropped, no `checkEnded` is raised,
 * and so the navigation state is the same object as before. A later Check that ends still moves
 * the view to the Overview.
 *
 * Limits: the `App` effect itself is covered by a component test in task 12.1, not here. The
 * effect's rule is rewritten in this file as `raisesCheckEnded`, so this test checks the reducer
 * and rules state around that rule, not the effect's code. Workbook states are built by hand.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbNavEvent, arbNavState } from '../../testing/arbNav';
import { arbRulesState, rulesWith, runningCheck } from '../../testing/arbRulesState';
import { loadedWith, workWith } from '../../testing/arbWorkbookState';
import { rulesReducer } from '../../rules/state/rulesState';
import type { RulesState } from '../../rules/state/rulesState';
import type { NavEvent, NavState, View } from './navState';
import { INITIAL_NAV, navReducer, screenFor } from './navState';

// The model: the last seen id and the view, written without the reducer's code.
function model(state: NavState, event: NavEvent): NavState {
  switch (event.type) {
    case 'checkEnded':
      if (state.seenCheckEnd === event.id) return state;
      return { view: { step: 3, view: 'overview' }, seenCheckEnd: event.id, pendingOpen: state.pendingOpen };
    case 'stepChosen': {
      const view: View = event.step === 1 ? { step: 1 } : event.step === 2 ? { step: 2, fix: null } : { step: 3, view: 'overview' };
      return { ...state, view };
    }
    case 'viewChosen':
      return { ...state, view: { step: 3, view: event.view } };
    case 'detailOpened':
      return { ...state, view: { step: 3, view: { detail: event.id } } };
    case 'fixNeeded':
      return { ...state, view: { step: 2, fix: event.draft } };
    case 'fixCleared':
      return state.view.step === 2 && state.view.fix !== null ? { ...state, view: { step: 2, fix: null } } : state;
    case 'openStarted':
      return { ...state, pendingOpen: event.kind };
    case 'openEnded': {
      if (event.result === 'no_formulas') return { ...state, view: { step: 1 }, pendingOpen: null };
      if (event.result === 'rejected') {
        // A rejected recheck keeps the view (R 12.11). Any other rejected open goes to step 1.
        return state.pendingOpen === 'recheck' ? { ...state, pendingOpen: null } : { ...state, view: { step: 1 }, pendingOpen: null };
      }
      const p = state.pendingOpen;
      if (p === 'file' || p === 'sample') return { ...state, view: { step: 2, fix: null }, pendingOpen: null };
      // Edited for J1: the sample run opens Step 2 first, unless it already moved to Step 3.
      if (p === 'guided') return { ...state, view: state.view.step === 3 ? state.view : { step: 2, fix: null }, pendingOpen: null };
      if (p === 'recheck') return { ...state, pendingOpen: null };
      return state;
    }
  }
}

// The "Overview first" rule of the design: `checkEnded` is raised when a Check that was running is
// gone and the workbook key is still the one the Check started with.
function raisesCheckEnded(before: RulesState, after: RulesState, startKey: object | null): boolean {
  return before.check !== null && after.check === null && after.workbookKey === startKey;
}

const READY = workWith({ phase: 'ready', current: loadedWith([4]) });

describe('Feature: guided-check-ui, Property 9: The Overview follows every ended Check', () => {
  it('matches the model, and shows the Overview family after every ended Check', () => {
    fc.assert(
      fc.property(fc.array(arbNavEvent, { minLength: 1, maxLength: 40 }), arbNavState, arbRulesState, (events, start, rules) => {
        let actual = start;
        let expectedState = start;
        for (const event of events) {
          const prevActual = actual;
          actual = navReducer(actual, event);
          expectedState = model(expectedState, event);
          expect(actual).toEqual(expectedState);
          if (event.type === 'checkEnded' && prevActual.seenCheckEnd === event.id) {
            expect(actual).toBe(prevActual);
          } else if (event.type === 'checkEnded') {
            const ended = rules.check === null ? rules : { ...rules, check: null };
            expect(['overview', 'all_clear']).toContain(screenFor(READY, ended, actual));
            const newer = rulesWith([null], runningCheck(event.id + 1, [1]));
            expect(screenFor(READY, newer, actual)).toBe('checking');
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('a workbook replacement drops a running Check, raises no checkEnded and keeps the view', () => {
    fc.assert(
      fc.property(arbNavState, fc.array(arbNavEvent, { maxLength: 10 }), fc.integer({ min: 1, max: 4 }), (start, prefix, checkId) => {
        // A prefix of events moves the view anywhere the user can go.
        let nav = start;
        for (const event of prefix) nav = navReducer(nav, event);

        // A Check is running on workbook A.
        const running = rulesWith([null, null], runningCheck(checkId, [1, 2]));
        const startKey = running.workbookKey;
        const workA = workWith({ phase: 'ready', current: loadedWith([4], 'a.xlsx') });

        // Workbook B replaces A. Spec 2's reducer drops the Check.
        const newKey = {};
        const afterRules = rulesReducer(running, { type: 'workbookChanged', key: newKey });
        const workB = workWith({ phase: 'ready', current: loadedWith([4], 'b.xlsx') });

        expect(workB.current).not.toBe(workA.current);
        expect(workB.current?.summary.fileName).not.toBe(workA.current?.summary.fileName);
        expect(running.check).not.toBeNull();
        expect(afterRules.check).toBeNull();
        expect(afterRules.workbookKey).toBe(newKey);
        expect(afterRules.workbookKey).not.toBe(startKey);

        // The page raises the end only by the rule above, so here it dispatches nothing.
        const dispatchEnd = (before: RulesState, after: RulesState, from: NavState): NavState =>
          raisesCheckEnded(before, after, startKey) ? navReducer(from, { type: 'checkEnded', id: checkId }) : from;
        const navAfter = dispatchEnd(running, afterRules, nav);
        expect(raisesCheckEnded(running, afterRules, startKey)).toBe(false);
        expect(navAfter).toBe(nav);
        expect(screenFor(workB, afterRules, navAfter)).not.toBe('checking');

        // The control: the same Check ending on the same workbook does raise the end.
        const endedSameKey = { ...running, check: null };
        expect(raisesCheckEnded(running, endedSameKey, startKey)).toBe(true);
        expect(dispatchEnd(running, endedSameKey, nav).seenCheckEnd).toBe(nav.seenCheckEnd === checkId ? nav.seenCheckEnd : checkId);

        // A later Check on workbook B that ends still moves the view to the Overview.
        const later = navReducer(navAfter, { type: 'checkEnded', id: 7 });
        expect(later.view).toEqual({ step: 3, view: 'overview' });
        expect(later.seenCheckEnd).toBe(7);
      }),
      { numRuns: 200 },
    );
  });

  it('a repeat of the same id changes nothing, wherever the page went in between', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 4 }), fc.array(arbNavEvent, { maxLength: 10 }), (id, between) => {
        let state = navReducer(INITIAL_NAV, { type: 'checkEnded', id });
        const moved = between.filter((e) => e.type !== 'checkEnded');
        for (const event of moved) state = navReducer(state, event);
        expect(navReducer(state, { type: 'checkEnded', id })).toBe(state);
      }),
      { numRuns: 200 },
    );
  });

  it('a Check that ends while the user is on another Screen still moves to the Overview', () => {
    fc.assert(
      fc.property(arbNavState, fc.integer({ min: 5, max: 9 }), (nav, id) => {
        const next = navReducer(nav, { type: 'checkEnded', id });
        expect(next.view).toEqual({ step: 3, view: 'overview' });
        expect(next.seenCheckEnd).toBe(id);
      }),
      { numRuns: 200 },
    );
  });
});
