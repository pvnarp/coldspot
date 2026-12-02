import { describe, expect, it } from 'vitest';
import { INITIAL_NAV } from './navState';
import type { NavState } from './navState';
import { stepsFor } from './stepTrack';
import { EMPTY_WORK, ENGINE_FAILURE, REJECTION, loadedWith, workWith } from '../../testing/arbWorkbookState';
import { NO_RULES, rulesWith, runningCheck } from '../../testing/arbRulesState';

const READY = workWith({ phase: 'ready', current: loadedWith([3]) });
const NO_FORMULAS = workWith({ phase: 'ready', current: loadedWith([0]) });

function nav(patch: Partial<NavState>): NavState {
  return { ...INITIAL_NAV, ...patch };
}

describe('stepsFor', () => {
  it('returns the three Steps in order with their labels', () => {
    const steps = stepsFor(EMPTY_WORK, NO_RULES, INITIAL_NAV);
    expect(steps.map((s) => s.step)).toEqual([1, 2, 3]);
    expect(steps.map((s) => s.label)).toEqual(['1 Open a sheet', '2 Say what should hold', '3 See what breaks']);
  });

  it('no workbook: Steps 2 and 3 are unavailable, Step 1 is current and not done', () => {
    const [one, two, three] = stepsFor(EMPTY_WORK, NO_RULES, INITIAL_NAV);
    expect(one).toMatchObject({ available: true, current: true, done: false });
    expect(two).toMatchObject({ available: false, current: false, done: false });
    expect(three).toMatchObject({ available: false, current: false, done: false });
  });

  it('a workbook with no Formula_Cell: Step 2 is unavailable and Step 1 is not done', () => {
    const [one, two, three] = stepsFor(NO_FORMULAS, NO_RULES, INITIAL_NAV);
    expect(one).toMatchObject({ available: true, done: false, current: true });
    expect(two.available).toBe(false);
    expect(three.available).toBe(false);
  });

  it('a workbook with a Formula_Cell: Step 1 is done and Step 2 is available', () => {
    const [one, two, three] = stepsFor(READY, NO_RULES, nav({ view: { step: 2, fix: null } }));
    expect(one).toMatchObject({ available: true, done: true, current: false });
    expect(two).toMatchObject({ available: true, done: false, current: true });
    expect(three.available).toBe(false);
  });

  it('a running Check: Step 3 is available and Steps 1 and 2 stay available', () => {
    const rules = rulesWith([null], runningCheck(1, [1]));
    const [one, two, three] = stepsFor(READY, rules, nav({ view: { step: 3, view: 'overview' } }));
    expect(one.available).toBe(true);
    expect(two.available).toBe(true);
    expect(three).toMatchObject({ available: true, current: true, done: false });
    expect(two.done).toBe(true);
  });

  it('a running Check seen from Step 2: Step 2 stays current', () => {
    const rules = rulesWith([null], runningCheck(1, [1]));
    const steps = stepsFor(READY, rules, nav({ view: { step: 2, fix: null } }));
    expect(steps.map((s) => s.current)).toEqual([false, true, false]);
    expect(steps.every((s) => s.available)).toBe(true);
  });

  it('results present: Step 3 is available and Step 2 is done, Step 3 never is', () => {
    const [, two, three] = stepsFor(READY, rulesWith(['broken']), nav({ view: { step: 3, view: 'overview' } }));
    expect(two).toMatchObject({ available: true, done: true });
    expect(three).toMatchObject({ available: true, current: true, done: false });
  });

  it('rules with no result and no Check: Step 3 is unavailable and Step 2 is not done', () => {
    const [, two, three] = stepsFor(READY, rulesWith([null, null]), nav({ view: { step: 2, fix: null } }));
    expect(two.done).toBe(false);
    expect(three.available).toBe(false);
  });

  it('a result with no rule left cannot make Step 2 done', () => {
    const [, two] = stepsFor(READY, rulesWith([]), nav({ view: { step: 2, fix: null } }));
    expect(two.done).toBe(false);
  });

  it('current follows the Screen: Loading, the File_Problem and the Fix_Screen', () => {
    const loading = stepsFor(workWith({ phase: 'loading' }), NO_RULES, nav({ pendingOpen: 'file' }));
    expect(loading.map((s) => s.current)).toEqual([true, false, false]);
    const failed = stepsFor(workWith({ engineFailure: ENGINE_FAILURE }), NO_RULES, nav({ view: { step: 3, view: 'overview' } }));
    expect(failed.map((s) => s.current)).toEqual([true, false, false]);
    const rejected = stepsFor(workWith({ rejection: REJECTION }), NO_RULES, INITIAL_NAV);
    expect(rejected.map((s) => s.current)).toEqual([true, false, false]);
    const fix = stepsFor(READY, rulesWith([]), nav({ view: { step: 2, fix: { templateId: 'x', slots: {}, editing: null } } }));
    expect(fix.map((s) => s.current)).toEqual([false, true, false]);
  });

  it('shows Step 3 as current on the Results_View, the detail and the All_Clear_State', () => {
    const detail = stepsFor(READY, rulesWith(['broken']), nav({ view: { step: 3, view: { detail: 1 } } }));
    expect(detail.map((s) => s.current)).toEqual([false, false, true]);
    const findings = stepsFor(READY, rulesWith(['broken']), nav({ view: { step: 3, view: 'findings' } }));
    expect(findings.map((s) => s.current)).toEqual([false, false, true]);
    const clear = stepsFor(READY, rulesWith(['holds']), nav({ view: { step: 3, view: 'overview' } }));
    expect(clear.map((s) => s.current)).toEqual([false, false, true]);
  });
});
