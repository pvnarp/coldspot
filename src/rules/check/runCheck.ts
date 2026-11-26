// The Check: every rule in order, with progress events (tasks 18.1 and 18.2; design, "Check of one
// rule", Decisions R1 and R10, and the error table).
//
// Rules run one after another in the order given. The result of one rule (Not_Run, Can't_Test or
// Broken) never stops the next. There is no cancel. The list is copied at the start, so a rule added
// during a Check is not part of it. Yielding to the page happens in `CheckContext.send` (task 13.4).
//
// Task 18.2 adds:
// - Stale work. `checkRule` answers `stale` when `isCurrent` turned false. A stale rule is dropped
//   and the Check goes on. When `isCheckCurrent` turns false (the workbook was replaced, or the
//   store ended this Check), the Check ends with `stale`, sends nothing more and reports nothing
//   more but `checkEnded`. PR #49 review round 1 (blocking 3) replaced Kiro's first reading, "no
//   rule of the list is current any more", which also ended a Check whose only rule was edited.
// - Pause. While a file opens, `send` waits on `untilNotLoading` and reads `isLoading` again after
//   each wait (blocking 2). This module wraps `untilNotLoading` so the wait is reported as
//   `checkPaused` true, then false once nothing is loading. `send` calls it only while `isLoading`
//   is true, so a ready workbook never shows a pause (should fix 3).
// - Engine failure. The Check ends with `engineFailed` and the failing rule reports no result.
// - Exceptions. An unexpected exception anywhere in a rule's turn gives the rule Not_Run with
//   `{ internal: true }` and the Scenarios_Tried of the runs it sent, one `logFault` record of the
//   category and code only, and the Check goes on (blocking 1, should fix 4). This is the only
//   `safeLog` call site in `src/rules`. The error object is never read, so its text cannot reach
//   the log or a result.
// - Late reports. Nothing is reported after `checkEnded`.
// - Yielding between rules. A rule that sends nothing never reaches the yield in `send`, so the
//   Check also yields between rules when YIELD_INTERVAL_MS has passed (should fix 2).

import { logFault } from '../../log/safeLog';
import type { Rule, RuleResult } from '../types';
import { checkRule } from './checkRule';
import { YIELD_INTERVAL_MS } from './context';
import type { CheckDeps, CheckEnd, CheckEvent, RunCounts } from './context';

function internalResult(rule: Rule, counts: Readonly<RunCounts> | undefined): RuleResult {
  return {
    ruleId: rule.id,
    revision: rule.revision,
    status: 'notRun',
    scenariosTried: counts === undefined ? 0 : counts.baseline + counts.probe + counts.reference,
    notRun: { internal: true },
  };
}

export async function runCheck(deps: CheckDeps, rules: readonly Rule[]): Promise<CheckEnd> {
  const list = [...rules];
  const { checkId } = deps;
  let ended = false;

  const report = (event: CheckEvent): void => {
    if (ended) return;
    if (event.type === 'checkEnded') ended = true;
    deps.report(event);
  };

  const untilNotLoading = async (): Promise<void> => {
    report({ type: 'checkPaused', checkId, paused: true });
    await deps.untilNotLoading();
    if (!deps.isLoading() && deps.isCheckCurrent()) report({ type: 'checkPaused', checkId, paused: false });
  };

  const inner: CheckDeps = { ...deps, report, untilNotLoading };

  const finish = (end: CheckEnd): CheckEnd => {
    report({ type: 'checkEnded', checkId });
    return end;
  };

  let lastYield = deps.clock();

  for (const rule of list) {
    if (!deps.isCheckCurrent()) return finish('stale');
    let counts: Readonly<RunCounts> | undefined;
    let result: Awaited<ReturnType<typeof checkRule>>;
    try {
      if (!deps.isCurrent(rule.id, rule.revision)) continue;
      report({ type: 'ruleStarted', checkId, id: rule.id });
      result = await checkRule(inner, rule, (c) => {
        counts = c;
      });
      if (result === 'engineFailed') return finish('engineFailed');
      if (!deps.isCheckCurrent()) return finish('stale');
      if (result !== 'stale' && !deps.isCurrent(rule.id, rule.revision)) result = 'stale';
    } catch {
      logFault({ category: 'rules', code: 'rules_exception' });
      result = internalResult(rule, counts);
    }
    if (result !== 'stale') {
      report({ type: 'ruleChecked', checkId, id: rule.id, revision: rule.revision, result });
    }

    if (deps.clock() - lastYield >= YIELD_INTERVAL_MS) {
      await deps.yieldToPage();
      lastYield = deps.clock();
    }
  }
  if (!deps.isCheckCurrent()) return finish('stale');
  return finish('finished');
}
