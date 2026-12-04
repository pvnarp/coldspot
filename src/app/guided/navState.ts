// Navigation state of the guided page and the one function that picks its Screen (spec 3, design
// "NavState and Screen"). Pure: no React, no storage. Types only come from `src/client` and
// `src/rules`.

import type { WorkbookState } from '../../client/workbookState';
import type { RulesState } from '../../rules/state/rulesState';
import type { BindingIssue, RuleId } from '../../rules/types';
import type { Screen, TemplateId } from './screenTypes';

/** The failed template, kept as typed. Held in memory only, never serialized or logged. */
export interface FixDraft {
  templateId: TemplateId;
  slots: Record<string, string>;
  editing: RuleId | null;
}

export type View =
  | { step: 1 }
  | { step: 2; fix: FixDraft | null }
  | { step: 3; view: 'overview' | 'findings' | { detail: RuleId } };

export interface NavState {
  view: View;
  /** The id of the last Check whose end this state has seen. Moves the page to the Overview once per Check. */
  seenCheckEnd: number | null;
  /** Which open the page started: a file, a sample from the list, the Guided_Run, or a recheck. */
  pendingOpen: 'file' | 'sample' | 'guided' | 'recheck' | null;
}

/** How an open ended: the file loaded, was rejected, or loaded with no Formula_Cell. */
export type OpenResult = 'loaded' | 'rejected' | 'no_formulas';

export type NavEvent =
  | { type: 'stepChosen'; step: 1 | 2 | 3 }
  | { type: 'viewChosen'; view: 'overview' | 'findings' }
  | { type: 'detailOpened'; id: RuleId }
  | { type: 'fixNeeded'; draft: FixDraft; issues: BindingIssue[] }
  | { type: 'fixCleared' }
  | { type: 'openStarted'; kind: 'file' | 'sample' | 'guided' | 'recheck' }
  | { type: 'openEnded'; result: OpenResult }
  | { type: 'checkEnded'; id: number };

export const INITIAL_NAV: NavState = { view: { step: 1 }, seenCheckEnd: null, pendingOpen: null };

const OVERVIEW: View = { step: 3, view: 'overview' };

// A rejected recheck keeps the view, because the old workbook, Rules and results stay and the
// File_Problem shows beside the Recheck_Row (Requirement 12, criterion 11). Any other rejection goes
// to step 1 so the File_Problem shows. A loaded workbook with no Formula_Cell is reported as
// `no_formulas` and always goes to step 1 (Requirement 12, criterion 12). A load moves by the kind
// of open: a file or a sample opens the Say_Screen, the Guided_Run opens the Say_Screen with the
// filled rule (J1) and then runs the Check, a recheck stays where it is.
function openEnded(state: NavState, result: OpenResult): NavState {
  if (result === 'no_formulas') return { ...state, view: { step: 1 }, pendingOpen: null };
  if (result === 'rejected') {
    if (state.pendingOpen === 'recheck') return { ...state, pendingOpen: null };
    return { ...state, view: { step: 1 }, pendingOpen: null };
  }
  switch (state.pendingOpen) {
    case 'file':
    case 'sample':
      return { ...state, view: { step: 2, fix: null }, pendingOpen: null };
    case 'guided':
      // The sample run shows Step 2 with the filled rule first; under Reduced_Motion the run has moved
      // to Step 3 already and stays there (J1).
      return { ...state, view: state.view.step === 3 ? state.view : { step: 2, fix: null }, pendingOpen: null };
    case 'recheck':
      return { ...state, pendingOpen: null };
    case null:
      return state;
  }
}

export function navReducer(state: NavState, event: NavEvent): NavState {
  switch (event.type) {
    case 'stepChosen': {
      // Touches the view only (Requirement 1, criterion 6).
      if (event.step === 1) return { ...state, view: { step: 1 } };
      if (event.step === 2) return { ...state, view: { step: 2, fix: null } };
      return { ...state, view: { step: 3, view: 'overview' } };
    }
    case 'viewChosen':
      return { ...state, view: { step: 3, view: event.view } };
    case 'detailOpened':
      return { ...state, view: { step: 3, view: { detail: event.id } } };
    case 'fixNeeded':
      // The issues are shown by the Fix_Screen from its own validation. They are not kept here.
      return { ...state, view: { step: 2, fix: event.draft } };
    case 'fixCleared':
      if (state.view.step !== 2 || state.view.fix === null) return state;
      return { ...state, view: { step: 2, fix: null } };
    case 'openStarted':
      return { ...state, pendingOpen: event.kind };
    case 'openEnded':
      return openEnded(state, event.result);
    case 'checkEnded':
      if (state.seenCheckEnd === event.id) return state;
      return { ...state, view: OVERVIEW, seenCheckEnd: event.id };
  }
}

function formulaCellTotal(work: WorkbookState): number {
  if (work.current === null) return 0;
  return work.current.summary.sheets.reduce((sum, sheet) => sum + sheet.formulaCellCount, 0);
}

function isBroken(rules: RulesState, id: RuleId): boolean {
  const entry = rules.rules.find((e) => e.rule.id === id);
  return entry !== undefined && entry.result !== null && entry.result.status === 'broken';
}

// The ten rows of "Three inputs, one Screen", first match wins. Total, and free of side effects.
export function screenFor(work: WorkbookState, rules: RulesState, nav: NavState): Screen {
  const view = nav.view;
  // 1
  if (work.engineFailure !== null) return 'file_problem';
  // 2 (a recheck that is loading stays where it is)
  if (work.phase === 'loading' && nav.pendingOpen !== 'recheck') return 'loading';
  // 3
  if (rules.check !== null && view.step === 3) return 'checking';
  // 4
  if (view.step === 1 || work.current === null) {
    if (work.rejection !== null || (work.current !== null && formulaCellTotal(work) === 0)) return 'file_problem';
    return 'landing';
  }
  // 5, 6
  if (view.step === 2) return view.fix !== null ? 'fix' : 'say';
  // 7
  if (typeof view.view === 'object' && isBroken(rules, view.view.detail)) return 'detail';
  // 8
  if (view.view === 'findings' || typeof view.view === 'object') return 'findings';
  // 9
  if (rules.rules.length > 0 && rules.rules.every((e) => e.result !== null && e.result.status === 'holds')) {
    return 'all_clear';
  }
  // 10
  return 'overview';
}
