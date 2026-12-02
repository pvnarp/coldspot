import fc from 'fast-check';
import { BUNDLED_RULES } from '../rules/bundled/bundledRules';
import type { CheckProgress, RuleEntry, RulesState } from '../rules/state/rulesState';
import type { RuleResult, RuleSpec, RuleStatus } from '../rules/types';

// Generators and plain builders of `RulesState` for the guided page tests (spec 3, tasks 4.1 to
// 4.5). Rule specs are the first bundled spec: navigation never reads a spec.

const SPEC: RuleSpec = (BUNDLED_RULES[0] as (typeof BUNDLED_RULES)[number]).spec;

export const STATUSES: readonly RuleStatus[] = ['holds', 'broken', 'cantTest', 'notRun'];

export function resultOf(ruleId: number, status: RuleStatus): RuleResult {
  return { ruleId, revision: 0, status, scenariosTried: 0 };
}

export function entryOf(id: number, status: RuleStatus | null): RuleEntry {
  return { rule: { id, revision: 0, spec: SPEC }, result: status === null ? null : resultOf(id, status) };
}

export const NO_RULES: RulesState = {
  workbookKey: null,
  rules: [],
  check: null,
  nextRuleId: 1,
  nextCheckId: 1,
};

export function rulesWith(statuses: readonly (RuleStatus | null)[], check: CheckProgress | null = null): RulesState {
  const rules = statuses.map((s, i) => entryOf(i + 1, s));
  return { workbookKey: {}, rules, check, nextRuleId: rules.length + 1, nextCheckId: 2 };
}

export function runningCheck(id: number, ruleIds: number[]): CheckProgress {
  return { id, ruleIds, finished: 0, running: ruleIds[0] ?? null, paused: false };
}

// No check, a running check, and results of every status (also not checked yet).
export const arbRulesState: fc.Arbitrary<RulesState> = fc
  .tuple(
    fc.array(fc.option(fc.constantFrom(...STATUSES), { nil: null }), { minLength: 0, maxLength: 5 }),
    fc.boolean(),
    fc.integer({ min: 1, max: 4 }),
  )
  .map(([statuses, running, checkId]) =>
    rulesWith(statuses, running ? runningCheck(checkId, statuses.map((_, i) => i + 1)) : null),
  );
