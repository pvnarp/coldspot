import { describe, expect, it } from 'vitest';
import { INITIAL_NAV, navReducer, screenFor } from './navState';
import type { FixDraft, NavState } from './navState';
import {
  EMPTY_WORK,
  ENGINE_FAILURE,
  PARTIAL_LOAD,
  REJECTION,
  loadedWith,
  workWith,
} from '../../testing/arbWorkbookState';
import { NO_RULES, rulesWith, runningCheck } from '../../testing/arbRulesState';

const READY = workWith({ phase: 'ready', current: loadedWith([3]) });
const NO_FORMULAS = workWith({ phase: 'ready', current: loadedWith([0, 0]) });
const DRAFT: FixDraft = { templateId: 'bounds', slots: { a: 'B2' }, editing: null };

function nav(patch: Partial<NavState>): NavState {
  return { ...INITIAL_NAV, ...patch };
}

describe('INITIAL_NAV', () => {
  it('starts on step 1 with nothing seen and no open pending', () => {
    expect(INITIAL_NAV).toEqual({ view: { step: 1 }, seenCheckEnd: null, pendingOpen: null });
  });
});

describe('screenFor, row by row', () => {
  it('row 1: an engine failure wins over every other state', () => {
    const work = workWith({ phase: 'loading', current: loadedWith([2]), engineFailure: ENGINE_FAILURE, rejection: REJECTION });
    const rules = rulesWith(['holds'], runningCheck(1, [1]));
    const views = [{ step: 1 }, { step: 2, fix: DRAFT }, { step: 3, view: 'findings' }, { step: 3, view: { detail: 1 } }] as const;
    for (const view of views) {
      expect(screenFor(work, rules, nav({ view, pendingOpen: 'recheck' }))).toBe('file_problem');
    }
  });

  it('row 2: loading shows Loading, except for a recheck', () => {
    const loading = workWith({ phase: 'loading', current: null });
    expect(screenFor(loading, NO_RULES, INITIAL_NAV)).toBe('loading');
    expect(screenFor(loading, NO_RULES, nav({ pendingOpen: 'file' }))).toBe('loading');
    expect(screenFor(loading, NO_RULES, nav({ pendingOpen: 'guided' }))).toBe('loading');
  });

  it('row 2: a recheck that is loading stays on the Results_View', () => {
    const work = workWith({ phase: 'loading', current: loadedWith([2]) });
    const rules = rulesWith(['broken']);
    expect(screenFor(work, rules, nav({ view: { step: 3, view: 'findings' }, pendingOpen: 'recheck' }))).toBe('findings');
  });

  it('row 3: a running check on step 3 shows the Checking_Screen', () => {
    const rules = rulesWith([null], runningCheck(1, [1]));
    expect(screenFor(READY, rules, nav({ view: { step: 3, view: 'overview' } }))).toBe('checking');
    expect(screenFor(READY, rules, nav({ view: { step: 3, view: 'findings' } }))).toBe('checking');
  });

  it('row 3: a running check does not take over steps 1 and 2', () => {
    const rules = rulesWith([null], runningCheck(1, [1]));
    expect(screenFor(READY, rules, nav({ view: { step: 1 } }))).toBe('landing');
    expect(screenFor(READY, rules, nav({ view: { step: 2, fix: null } }))).toBe('say');
  });

  it('row 4: step 1 or no workbook shows the Landing', () => {
    expect(screenFor(EMPTY_WORK, NO_RULES, INITIAL_NAV)).toBe('landing');
    expect(screenFor(READY, NO_RULES, INITIAL_NAV)).toBe('landing');
    expect(screenFor(EMPTY_WORK, NO_RULES, nav({ view: { step: 3, view: 'overview' } }))).toBe('landing');
    expect(screenFor(EMPTY_WORK, NO_RULES, nav({ view: { step: 2, fix: null } }))).toBe('landing');
  });

  it('row 4: a rejection shows the File_Problem, with a workbook loaded or not', () => {
    expect(screenFor(workWith({ rejection: REJECTION }), NO_RULES, INITIAL_NAV)).toBe('file_problem');
    expect(screenFor({ ...READY, rejection: REJECTION }, rulesWith(['holds']), INITIAL_NAV)).toBe('file_problem');
  });

  it('row 4: a workbook with no Formula_Cell shows the File_Problem', () => {
    expect(screenFor(NO_FORMULAS, NO_RULES, INITIAL_NAV)).toBe('file_problem');
  });

  it('row 4: the formula count is the sum over sheets', () => {
    expect(screenFor(workWith({ phase: 'ready', current: loadedWith([0, 0, 1]) }), NO_RULES, INITIAL_NAV)).toBe('landing');
    expect(screenFor(workWith({ phase: 'ready', current: loadedWith([]) }), NO_RULES, INITIAL_NAV)).toBe('file_problem');
  });

  it('row 4: a partial load alone is the Landing', () => {
    expect(screenFor(workWith({ partialLoad: PARTIAL_LOAD }), NO_RULES, INITIAL_NAV)).toBe('landing');
  });

  it('row 5: step 2 with a fix draft shows the Fix_Screen', () => {
    expect(screenFor(READY, rulesWith([]), nav({ view: { step: 2, fix: DRAFT } }))).toBe('fix');
  });

  it('row 6: step 2 without a draft shows the Say_Screen', () => {
    expect(screenFor(READY, rulesWith([]), nav({ view: { step: 2, fix: null } }))).toBe('say');
  });

  it('row 7: a detail view of a Broken rule shows the Finding_Detail', () => {
    const rules = rulesWith(['holds', 'broken']);
    expect(screenFor(READY, rules, nav({ view: { step: 3, view: { detail: 2 } } }))).toBe('detail');
  });

  it('row 8: the findings view shows the Results_View', () => {
    expect(screenFor(READY, rulesWith(['broken']), nav({ view: { step: 3, view: 'findings' } }))).toBe('findings');
  });

  it('row 8: a detail view whose rule is no longer Broken shows the Results_View', () => {
    const view = { step: 3, view: { detail: 1 } } as const;
    expect(screenFor(READY, rulesWith(['holds', 'broken']), nav({ view }))).toBe('findings');
    expect(screenFor(READY, rulesWith(['cantTest']), nav({ view }))).toBe('findings');
    expect(screenFor(READY, rulesWith([null]), nav({ view }))).toBe('findings');
    expect(screenFor(READY, rulesWith([]), nav({ view }))).toBe('findings');
    expect(screenFor(READY, rulesWith(['broken']), nav({ view: { step: 3, view: { detail: 9 } } }))).toBe('findings');
  });

  it('row 9: every rule Holds and at least one exists shows the All_Clear_State', () => {
    const view = { step: 3, view: 'overview' } as const;
    expect(screenFor(READY, rulesWith(['holds', 'holds']), nav({ view }))).toBe('all_clear');
    expect(screenFor(READY, rulesWith(['holds', 'notRun']), nav({ view }))).toBe('overview');
    expect(screenFor(READY, rulesWith(['holds', null]), nav({ view }))).toBe('overview');
  });

  it('row 10: otherwise the Overview, also with no rule at all', () => {
    const view = { step: 3, view: 'overview' } as const;
    expect(screenFor(READY, rulesWith(['broken', 'holds']), nav({ view }))).toBe('overview');
    expect(screenFor(READY, rulesWith([]), nav({ view }))).toBe('overview');
  });

  it('is a pure function of its arguments', () => {
    const rules = rulesWith(['broken']);
    const n = nav({ view: { step: 3, view: 'overview' } });
    expect(screenFor(READY, rules, n)).toBe(screenFor(READY, rules, n));
  });
});

describe('navReducer, one case per event', () => {
  it('stepChosen 1, 2 and 3 set only the view', () => {
    const start = nav({ view: { step: 3, view: 'findings' }, seenCheckEnd: 4, pendingOpen: 'file' });
    expect(navReducer(start, { type: 'stepChosen', step: 1 })).toEqual({ ...start, view: { step: 1 } });
    expect(navReducer(start, { type: 'stepChosen', step: 2 })).toEqual({ ...start, view: { step: 2, fix: null } });
    expect(navReducer(nav({ view: { step: 1 }, seenCheckEnd: 4, pendingOpen: 'file' }), { type: 'stepChosen', step: 3 })).toEqual({
      view: { step: 3, view: 'overview' },
      seenCheckEnd: 4,
      pendingOpen: 'file',
    });
  });

  it('viewChosen sets the step 3 view and keeps the rest', () => {
    const start = nav({ seenCheckEnd: 2, pendingOpen: 'sample' });
    expect(navReducer(start, { type: 'viewChosen', view: 'findings' })).toEqual({ ...start, view: { step: 3, view: 'findings' } });
    expect(navReducer(start, { type: 'viewChosen', view: 'overview' })).toEqual({ ...start, view: { step: 3, view: 'overview' } });
  });

  it('detailOpened shows the detail of the rule', () => {
    expect(navReducer(INITIAL_NAV, { type: 'detailOpened', id: 7 }).view).toEqual({ step: 3, view: { detail: 7 } });
  });

  it('fixNeeded sets step 2 with the draft and keeps nothing of the issues', () => {
    const next = navReducer(INITIAL_NAV, {
      type: 'fixNeeded',
      draft: DRAFT,
      issues: [{ parameter: 'p', subject: 's', reasons: ['probe_range_missing'] }],
    });
    expect(next).toEqual({ ...INITIAL_NAV, view: { step: 2, fix: DRAFT } });
  });

  it('fixCleared drops the draft on step 2 and changes nothing elsewhere', () => {
    const onFix = nav({ view: { step: 2, fix: DRAFT } });
    expect(navReducer(onFix, { type: 'fixCleared' }).view).toEqual({ step: 2, fix: null });
    const other = nav({ view: { step: 3, view: 'findings' } });
    expect(navReducer(other, { type: 'fixCleared' })).toBe(other);
    expect(navReducer(INITIAL_NAV, { type: 'fixCleared' })).toBe(INITIAL_NAV);
  });

  it('openStarted records the kind of open', () => {
    for (const kind of ['file', 'sample', 'guided', 'recheck'] as const) {
      expect(navReducer(INITIAL_NAV, { type: 'openStarted', kind }).pendingOpen).toBe(kind);
    }
  });

  it('openEnded rejected on a file, sample or guided open clears the pending open and goes to step 1', () => {
    for (const pendingOpen of ['file', 'sample', 'guided', null] as const) {
      const start = nav({ view: { step: 2, fix: null }, pendingOpen, seenCheckEnd: 3 });
      expect(navReducer(start, { type: 'openEnded', result: 'rejected' })).toEqual({
        view: { step: 1 },
        seenCheckEnd: 3,
        pendingOpen: null,
      });
    }
  });

  it('openEnded rejected on a recheck keeps the view on Findings and clears the pending open (R 12.11)', () => {
    for (const view of ['findings', 'overview', { detail: 2 }] as const) {
      const start = nav({ view: { step: 3, view }, pendingOpen: 'recheck', seenCheckEnd: 3 });
      expect(navReducer(start, { type: 'openEnded', result: 'rejected' })).toEqual({
        view: { step: 3, view },
        seenCheckEnd: 3,
        pendingOpen: null,
      });
    }
  });

  it('tells a rejected recheck from a recheck that loads with no Formula_Cell (R 12.11 and 12.12)', () => {
    const start = nav({ view: { step: 3, view: 'findings' }, pendingOpen: 'recheck', seenCheckEnd: 3 });
    const rejected = navReducer(start, { type: 'openEnded', result: 'rejected' });
    const noFormulas = navReducer(start, { type: 'openEnded', result: 'no_formulas' });
    expect(rejected.view).toEqual({ step: 3, view: 'findings' });
    expect(noFormulas.view).toEqual({ step: 1 });
    expect(noFormulas.pendingOpen).toBeNull();
  });

  it('openEnded no_formulas goes to step 1 for every kind of open', () => {
    for (const pendingOpen of ['file', 'sample', 'guided', 'recheck', null] as const) {
      const start = nav({ view: { step: 3, view: 'overview' }, pendingOpen });
      expect(navReducer(start, { type: 'openEnded', result: 'no_formulas' }).view).toEqual({ step: 1 });
    }
  });

  it('openEnded loaded clears the pending open and moves by the kind of open', () => {
    const base = nav({ seenCheckEnd: 3 });
    expect(navReducer({ ...base, pendingOpen: 'file' }, { type: 'openEnded', result: 'loaded' })).toEqual({
      view: { step: 2, fix: null },
      seenCheckEnd: 3,
      pendingOpen: null,
    });
    expect(navReducer({ ...base, pendingOpen: 'sample' }, { type: 'openEnded', result: 'loaded' }).view).toEqual({ step: 2, fix: null });
    // Edited for J1 (spec cold-read-design, Requirement 33): the sample run opens Step 2 with the
    // filled rule; a run that is already on Step 3 (Reduced_Motion) stays there.
    expect(navReducer({ ...base, pendingOpen: 'guided' }, { type: 'openEnded', result: 'loaded' }).view).toEqual({
      step: 2,
      fix: null,
    });
    const onThree = nav({ view: { step: 3, view: 'overview' }, pendingOpen: 'guided' });
    expect(navReducer(onThree, { type: 'openEnded', result: 'loaded' }).view).toEqual({ step: 3, view: 'overview' });
    const recheck = nav({ view: { step: 3, view: 'findings' }, pendingOpen: 'recheck' });
    expect(navReducer(recheck, { type: 'openEnded', result: 'loaded' })).toEqual({ ...recheck, pendingOpen: null });
    expect(navReducer(INITIAL_NAV, { type: 'openEnded', result: 'loaded' })).toBe(INITIAL_NAV);
  });

  it('checkEnded sets the Overview and the seen id', () => {
    const start = nav({ view: { step: 2, fix: DRAFT }, seenCheckEnd: 1, pendingOpen: 'guided' });
    expect(navReducer(start, { type: 'checkEnded', id: 2 })).toEqual({
      view: { step: 3, view: 'overview' },
      seenCheckEnd: 2,
      pendingOpen: 'guided',
    });
  });

  it('a second checkEnded for the same id changes nothing', () => {
    const once = navReducer(INITIAL_NAV, { type: 'checkEnded', id: 5 });
    const moved = navReducer(once, { type: 'viewChosen', view: 'findings' });
    expect(navReducer(moved, { type: 'checkEnded', id: 5 })).toBe(moved);
  });

  it('does not change the state it is given', () => {
    const start = nav({ view: { step: 2, fix: DRAFT } });
    const copy = structuredClone(start);
    navReducer(start, { type: 'checkEnded', id: 1 });
    navReducer(start, { type: 'stepChosen', step: 1 });
    expect(start).toEqual(copy);
  });
});
