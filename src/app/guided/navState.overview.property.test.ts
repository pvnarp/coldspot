/**
 * Feature: guided-check-ui, Property 9: The Overview follows every ended Check
 * Validates: Requirements 5.4, 5.8, 8.6, 10.17
 *
 * Generator: sequences of 1 to 40 steps. A step is a `NavEvent` (from `arbNavEvent`, with check ids
 * in 1 to 4 so they repeat), or a `dropped` marker, which stands for a Check dropped because its
 * workbook was replaced: the page raises no `checkEnded` for it, so the marker applies no event.
 * Oracle: `Model` below, a reducer written in this file that tracks the last seen id and the view.
 * After every event the reducer's state must equal the model's. After a `checkEnded` the Screen,
 * with a loaded workbook, must be the Overview, the All_Clear_State, or the Checking_Screen when a
 * newer Check is running. A repeat of the last seen id changes nothing.
 *
 * Limits: the `App` effect that raises `checkEnded` and compares workbook keys is covered by a
 * component test in task 12.1, not here. The marker `dropped` only shows that nothing moves the
 * view when no event is raised. The workbook and rules states are fixed per run, not generated.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbNavEvent, arbNavState } from '../../testing/arbNav';
import { arbRulesState, rulesWith, runningCheck } from '../../testing/arbRulesState';
import { loadedWith, workWith } from '../../testing/arbWorkbookState';
import type { NavEvent, NavState, View } from './navState';
import { INITIAL_NAV, navReducer, screenFor } from './navState';

type Step = { kind: 'event'; event: NavEvent } | { kind: 'dropped' };

const arbStep: fc.Arbitrary<Step> = fc.oneof(
  { weight: 5, arbitrary: arbNavEvent.map((event): Step => ({ kind: 'event', event })) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: 'dropped' }) },
);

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
      if (event.result === 'rejected') return { ...state, view: { step: 1 }, pendingOpen: null };
      const p = state.pendingOpen;
      if (p === 'file' || p === 'sample') return { ...state, view: { step: 2, fix: null }, pendingOpen: null };
      if (p === 'guided') return { ...state, view: { step: 3, view: 'overview' }, pendingOpen: null };
      if (p === 'recheck') return { ...state, pendingOpen: null };
      return state;
    }
  }
}

const READY = workWith({ phase: 'ready', current: loadedWith([4]) });

describe('Feature: guided-check-ui, Property 9: The Overview follows every ended Check', () => {
  it('matches the model, and shows the Overview family after every ended Check', () => {
    fc.assert(
      fc.property(fc.array(arbStep, { minLength: 1, maxLength: 40 }), arbNavState, arbRulesState, (steps, start, rules) => {
        let actual = start;
        let expectedState = start;
        for (const step of steps) {
          if (step.kind === 'dropped') continue; // no event is raised, so nothing may move the view
          const prevActual = actual;
          actual = navReducer(actual, step.event);
          expectedState = model(expectedState, step.event);
          expect(actual).toEqual(expectedState);
          if (step.event.type === 'checkEnded' && prevActual.seenCheckEnd === step.event.id) {
            expect(actual).toBe(prevActual);
          } else if (step.event.type === 'checkEnded') {
            const ended = rules.check === null ? rules : { ...rules, check: null };
            expect(['overview', 'all_clear']).toContain(screenFor(READY, ended, actual));
            const newer = rulesWith([null], runningCheck(step.event.id + 1, [1]));
            expect(screenFor(READY, newer, actual)).toBe('checking');
          }
        }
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
