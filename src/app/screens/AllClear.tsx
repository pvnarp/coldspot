// The All_Clear_State, the top of the Overview when every Rule holds (spec 3, Requirement 14 and
// design, "Step 3", the `AllClear` row). `allClearProps` is the pure builder that decides whether the
// state shows and what its numbers are. The words say "a test of those scenarios, not a proof"
// and never "passed", "verified", "proved", "proven", "safe" or "correct" (criterion 6).

import { groupThousands } from '../../rules/number/plain';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { TestableCount } from '../../rules/view/testableCount';
import { HeatButton } from '../parts/HeatButton';

export interface AllClearProps {
  /** The sum of the Scenarios_Tried of the Rules. */
  scenarios: number;
  /** The number of Rules. */
  rules: number;
  /** n - t of the Testable_Count: formula cells no rule can check. */
  unreachable: number;
  onAddRule(): void;
}

export type AllClearData = Omit<AllClearProps, 'onAddRule'>;

/** True if and only if the list is not empty and every status is Holds (Requirement 14, criteria 5 and 7). */
export function isAllClear(entries: readonly RuleEntry[]): boolean {
  return entries.length > 0 && entries.every((e) => e.result !== null && e.result.status === 'holds');
}

/** The numbers of the All_Clear_State, or null when it must not show. No DOM. */
export function allClearProps(entries: readonly RuleEntry[], counts: TestableCount): AllClearData | null {
  if (!isAllClear(entries)) return null;
  let scenarios = 0;
  for (const e of entries) scenarios += e.result === null ? 0 : e.result.scenariosTried;
  return { scenarios, rules: entries.length, unreachable: counts.total.n - counts.total.t };
}

export const ALL_CLEAR_HEADING = 'All clear';
export const ALL_CLEAR_LEAD = 'No rule broke in the scenarios Coldspot tried.';

export function allClearSummary(data: AllClearData): string {
  const scenarios = `${groupThousands(String(data.scenarios))} ${data.scenarios === 1 ? 'scenario' : 'scenarios'}`;
  const rules = `${groupThousands(String(data.rules))} ${data.rules === 1 ? 'rule' : 'rules'}`;
  return `${scenarios} across ${rules}. This is a test of those scenarios, not a proof.`;
}

/** The line about formula cells no rule can check, or null when there are none. */
export function allClearUnreachable(data: AllClearData): string | null {
  if (data.unreachable <= 0) return null;
  const cells = `${groupThousands(String(data.unreachable))} ${data.unreachable === 1 ? 'formula cell' : 'formula cells'}`;
  return `${cells} can't be tested, so no rule can check them.`;
}

export function AllClear({ scenarios, rules, unreachable, onAddRule }: AllClearProps): React.JSX.Element {
  const data: AllClearData = { scenarios, rules, unreachable };
  const other = allClearUnreachable(data);
  return (
    <section className="all-clear tint-holds">
      <h1>{ALL_CLEAR_HEADING}</h1>
      <p className="all-clear-lead">{ALL_CLEAR_LEAD}</p>
      <p className="all-clear-summary">{allClearSummary(data)}</p>
      {other === null ? null : <p className="all-clear-unreachable">{other}</p>}
      <HeatButton label="Add a rule" onClick={onAddRule} />
    </section>
  );
}
