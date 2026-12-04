// The rules state and its pure reducer (task 20.1; design "Rules state").
//
// Rules live in memory only. This module has no storage, file or server access. Events that carry a
// check id, a rule id or a revision are ignored when they do not match the current state, so a late
// report never shows a result for another Check, workbook or rule revision.

import { BUNDLED_RULES } from '../bundled/bundledRules';
import type { SampleId } from '../../samples/manifest';
import type { CheckEvent } from '../check/context';
import type { Rule, RuleId, RuleResult, RuleSpec } from '../types';

export interface RuleEntry {
  rule: Rule;
  /** `null` means not checked yet. */
  result: RuleResult | null;
}

export interface CheckProgress {
  id: number;
  ruleIds: RuleId[];
  finished: number;
  running: RuleId | null;
  paused: boolean;
  /** Scenarios sent so far for the running rule (Requirement 30.7). Absent before the first report. */
  scenarios?: { id: RuleId; tried: number; total: number };
}

function withoutScenarios(check: CheckProgress): CheckProgress {
  if (check.scenarios === undefined) return check;
  const copy: CheckProgress = { ...check };
  delete copy.scenarios;
  return copy;
}

export interface RulesState {
  /** Identity of `LoadedWorkbook.model`, or null when no workbook is loaded. */
  workbookKey: object | null;
  /** Order added, bundled first. */
  rules: RuleEntry[];
  check: CheckProgress | null;
  nextRuleId: number;
  nextCheckId: number;
}

export type RulesEvent =
  | { type: 'workbookChanged'; key: object | null; sampleId?: SampleId }
  | { type: 'ruleAdded'; spec: RuleSpec }
  | { type: 'ruleChanged'; id: RuleId; spec: RuleSpec }
  | { type: 'ruleRemoved'; id: RuleId }
  | { type: 'checkStarted' }
  // The Recheck_Row's carry-over (guided-check-ui Requirement 12, criterion 8): the exception to
  // criterion 3.4 of spec 2, which discards the rules of a replaced workbook.
  | { type: 'rulesCarried'; key: object; specs: readonly RuleSpec[] }
  | CheckEvent;

export const initialRulesState: RulesState = {
  workbookKey: null,
  rules: [],
  check: null,
  nextRuleId: 1,
  nextCheckId: 1,
};

function bundledFor(sampleId: SampleId | undefined, firstId: number): RuleEntry[] {
  if (sampleId === undefined) return [];
  return BUNDLED_RULES.filter((b) => b.sampleId === sampleId).map((b, i) => ({
    rule: { id: firstId + i, revision: 0, spec: b.spec },
    result: null,
  }));
}

function withRule(
  state: RulesState,
  id: RuleId,
  change: (entry: RuleEntry) => RuleEntry,
): RulesState {
  if (!state.rules.some((e) => e.rule.id === id)) return state;
  return { ...state, rules: state.rules.map((e) => (e.rule.id === id ? change(e) : e)) };
}

/**
 * The Check with no running rule when `id` was running. The panel cannot show a rule that was
 * removed, or the old revision of a changed one, as running (PR #50 review round 1, should fix 1).
 */
function notRunning(check: CheckProgress | null, id: RuleId): CheckProgress | null {
  return check !== null && check.running === id ? { ...check, running: null } : check;
}

/**
 * The Check without rule `id`, for a rule changed or removed while the Check runs. Its results are
 * dropped from the Check (Requirement 15, criterion 2), so it leaves `ruleIds` and a result already
 * counted leaves `finished`. A report for its new revision then names a rule outside the Check and
 * is ignored, so progress never passes the number of rules (PR #64 review round 1, blocking 2).
 * During a Check a result is always one counted by it, because `checkStarted` cleared every result.
 */
function withoutRule(check: CheckProgress | null, id: RuleId, counted: boolean): CheckProgress | null {
  const next = notRunning(check, id);
  if (next === null || !next.ruleIds.includes(id)) return next;
  return {
    ...next,
    ruleIds: next.ruleIds.filter((r) => r !== id),
    finished: counted ? next.finished - 1 : next.finished,
  };
}

function hasResult(state: RulesState, id: RuleId): boolean {
  return state.rules.some((e) => e.rule.id === id && e.result !== null);
}

export function rulesReducer(state: RulesState, event: RulesEvent): RulesState {
  switch (event.type) {
    case 'workbookChanged': {
      if (event.key === state.workbookKey) return state;
      if (event.key === null) {
        return { ...state, workbookKey: null, rules: [], check: null };
      }
      const rules = bundledFor(event.sampleId, state.nextRuleId);
      return {
        ...state,
        workbookKey: event.key,
        rules,
        check: null,
        nextRuleId: state.nextRuleId + rules.length,
      };
    }
    case 'ruleAdded': {
      if (state.workbookKey === null) return state;
      const entry: RuleEntry = {
        rule: { id: state.nextRuleId, revision: 0, spec: event.spec },
        result: null,
      };
      return { ...state, rules: [...state.rules, entry], nextRuleId: state.nextRuleId + 1 };
    }
    case 'ruleChanged': {
      const next = withRule(state, event.id, (e) => ({
        rule: { id: e.rule.id, revision: e.rule.revision + 1, spec: event.spec },
        result: null,
      }));
      return next === state
        ? state
        : { ...next, check: withoutRule(next.check, event.id, hasResult(state, event.id)) };
    }
    case 'ruleRemoved':
      return {
        ...state,
        rules: state.rules.filter((e) => e.rule.id !== event.id),
        check: withoutRule(state.check, event.id, hasResult(state, event.id)),
      };
    case 'checkStarted': {
      if (state.workbookKey === null || state.check !== null || state.rules.length === 0) {
        return state;
      }
      return {
        ...state,
        rules: state.rules.map((e) => ({ rule: e.rule, result: null })),
        check: {
          id: state.nextCheckId,
          ruleIds: state.rules.map((e) => e.rule.id),
          finished: 0,
          running: null,
          paused: false,
        },
        nextCheckId: state.nextCheckId + 1,
      };
    }
    case 'rulesCarried': {
      // Only for the workbook the store holds, and never during a Check. Fresh ids mean no late
      // report of an old Check can land on a carried rule.
      if (state.workbookKey === null || state.workbookKey !== event.key || state.check !== null) return state;
      const rules: RuleEntry[] = event.specs.map((spec, i) => ({
        rule: { id: state.nextRuleId + i, revision: 0, spec },
        result: null,
      }));
      return { ...state, rules, nextRuleId: state.nextRuleId + rules.length };
    }
    case 'ruleStarted': {
      const check = state.check;
      if (check === null || check.id !== event.checkId) return state;
      if (!state.rules.some((e) => e.rule.id === event.id)) return state;
      // A rule changed, removed or added since the Check started is not part of it, so the panel
      // never names it as running (PR #64 review round 2, blocking 1).
      if (!check.ruleIds.includes(event.id)) return state;
      return { ...state, check: { ...withoutScenarios(check), running: event.id } };
    }
    case 'ruleProgress': {
      const check = state.check;
      if (check === null || check.id !== event.checkId || check.running !== event.id) return state;
      if (!Number.isFinite(event.tried) || !Number.isFinite(event.total) || event.total < 1) return state;
      const tried = Math.max(0, Math.min(event.tried, event.total));
      return { ...state, check: { ...check, scenarios: { id: event.id, tried, total: event.total } } };
    }
    case 'ruleChecked': {
      const check = state.check;
      if (check === null || check.id !== event.checkId) return state;
      const entry = state.rules.find((e) => e.rule.id === event.id);
      if (entry === undefined || entry.rule.revision !== event.revision) return state;
      // Only a rule of this Check, once, and only a result that is its own (PR #50 review round 1,
      // should fix 2). `checkStarted` cleared every result, so a result already there was counted.
      if (!check.ruleIds.includes(event.id) || entry.result !== null) return state;
      if (event.result.ruleId !== event.id || event.result.revision !== event.revision) return state;
      return {
        ...state,
        rules: state.rules.map((e) =>
          e.rule.id === event.id ? { rule: e.rule, result: event.result } : e,
        ),
        check: { ...withoutScenarios(check), finished: check.finished + 1, running: null },
      };
    }
    case 'checkPaused': {
      const check = state.check;
      if (check === null || check.id !== event.checkId) return state;
      return { ...state, check: { ...check, paused: event.paused } };
    }
    case 'checkEnded': {
      const check = state.check;
      if (check === null || check.id !== event.checkId) return state;
      return { ...state, check: null };
    }
  }
}
