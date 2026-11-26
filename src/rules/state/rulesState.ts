// The rules state and its pure reducer (task 20.1; design "Rules state").
//
// Rules live in memory only. This module has no storage, file or server access. Events that carry a
// check id, a rule id or a revision are ignored when they do not match the current state, so a late
// report never shows a result for another Check, workbook or rule revision.

import { BUNDLED_RULES, type WidenedSampleId } from '../bundled/bundledRules';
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
  | { type: 'workbookChanged'; key: object | null; sampleId?: WidenedSampleId }
  | { type: 'ruleAdded'; spec: RuleSpec }
  | { type: 'ruleChanged'; id: RuleId; spec: RuleSpec }
  | { type: 'ruleRemoved'; id: RuleId }
  | { type: 'checkStarted' }
  | CheckEvent;

export const initialRulesState: RulesState = {
  workbookKey: null,
  rules: [],
  check: null,
  nextRuleId: 1,
  nextCheckId: 1,
};

function bundledFor(sampleId: WidenedSampleId | undefined, firstId: number): RuleEntry[] {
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
    case 'ruleChanged':
      return withRule(state, event.id, (e) => ({
        rule: { id: e.rule.id, revision: e.rule.revision + 1, spec: event.spec },
        result: null,
      }));
    case 'ruleRemoved':
      return {
        ...state,
        rules: state.rules.filter((e) => e.rule.id !== event.id),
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
    case 'ruleStarted': {
      const check = state.check;
      if (check === null || check.id !== event.checkId) return state;
      if (!state.rules.some((e) => e.rule.id === event.id)) return state;
      return { ...state, check: { ...check, running: event.id } };
    }
    case 'ruleChecked': {
      const check = state.check;
      if (check === null || check.id !== event.checkId) return state;
      const entry = state.rules.find((e) => e.rule.id === event.id);
      if (entry === undefined || entry.rule.revision !== event.revision) return state;
      return {
        ...state,
        rules: state.rules.map((e) =>
          e.rule.id === event.id ? { rule: e.rule, result: event.result } : e,
        ),
        check: { ...check, finished: check.finished + 1, running: null },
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
