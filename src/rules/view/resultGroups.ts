// The result groups of the Results_View and the Overview summary line (spec 3, Requirement 12,
// criterion 2; Requirement 10, criterion 2). Each rule is in exactly one group, in the order
// Broken, Holds, Can't test, Needs a fix. Empty groups are left out, and a rule with no current
// result is in no group. Pure: no DOM or React. It reads its argument and changes nothing.

import type { RuleEntry } from '../state/rulesState';
import type { RuleId, RuleStatus } from '../types';

/** The four group names; a subset of the page's `Verdict` (src/rules does not import src/app). */
export type ResultGroupKind = 'broken' | 'holds' | 'cant_test' | 'needs_fix';

export interface RuleRowView {
  ruleId: RuleId;
  entry: RuleEntry;
}

export interface ResultGroupView {
  kind: ResultGroupKind;
  name: string;
  count: number;
  rules: RuleRowView[];
}

const ORDER: readonly { status: RuleStatus; kind: ResultGroupKind; name: string }[] = [
  { status: 'broken', kind: 'broken', name: 'Broken' },
  { status: 'holds', kind: 'holds', name: 'Holds' },
  { status: 'cantTest', kind: 'cant_test', name: "Can't test" },
  { status: 'notRun', kind: 'needs_fix', name: 'Needs a fix' },
];

/** The status of a current result, or null when the rule has none (the view of `buildRuleView` agrees). */
function currentStatus(entry: RuleEntry): RuleStatus | null {
  const { rule, result } = entry;
  if (result === null || result.ruleId !== rule.id || result.revision !== rule.revision) return null;
  return result.status;
}

export function resultGroups(entries: readonly RuleEntry[]): ResultGroupView[] {
  const groups: ResultGroupView[] = [];
  for (const { status, kind, name } of ORDER) {
    const rules = entries
      .filter((entry) => currentStatus(entry) === status)
      .map((entry) => ({ ruleId: entry.rule.id, entry }));
    if (rules.length > 0) groups.push({ kind, name, count: rules.length, rules });
  }
  return groups;
}
