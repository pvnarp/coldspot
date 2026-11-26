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
//   `checkPaused` true, then false when the next run is posted. `send` calls it only while `isLoading`
//   is true, so a ready workbook never shows a pause (should fix 3). A pause is reported once, however
//   many waits it takes (round 2, should fix 2).
// - Engine failure. The Check ends with `engineFailed` and the failing rule reports no result.
// - Exceptions. An unexpected exception anywhere in a rule's turn gives the rule Not_Run with
//   `{ internal: true }` and the Scenarios_Tried of the runs it sent, one `logFault` record of the
//   category and code only, and the Check goes on (blocking 1, should fix 4). The result is reported
//   only when the rule and the Check are still current (round 2, blocking 1). Outside a rule's turn,
//   an exception from `isCheckCurrent` or `isCurrent` reads as "not current", one from `report` is
//   dropped, and one from `clock` or `yieldToPage` skips that yield, each with one `logFault`
//   record, so `checkEnded` is always reported and its end is never changed (round 2, blocking 2
//   and should fix 3). This is the only `safeLog` call site in `src/rules`. The error object is
//   never read, so its text cannot reach the log or a result.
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
  let paused = false;

  const fault = (): void => {
    logFault({ category: 'rules', code: 'rules_exception' });
  };

  const report = (event: CheckEvent): void => {
    if (ended) return;
    if (event.type === 'checkEnded') ended = true;
    try {
      deps.report(event);
    } catch {
      fault();
    }
  };

  // Freshness read outside a rule's turn. An exception reads as "not current".
  const checkCurrent = (): boolean => {
    try {
      return deps.isCheckCurrent();
    } catch {
      fault();
      return false;
    }
  };
  const ruleCurrent = (rule: Rule): boolean => {
    try {
      return deps.isCurrent(rule.id, rule.revision);
    } catch {
      fault();
      return false;
    }
  };

  const untilNotLoading = async (): Promise<void> => {
    if (!paused) {
      paused = true;
      report({ type: 'checkPaused', checkId, paused: true });
    }
    await deps.untilNotLoading();
  };

  // The Check goes on when its next run is posted, so the resume is reported right then. `send`
  // posts only after it read `isLoading` false and the Check current, and a Check that ends while
  // paused reports no resume (round 2, should fix 2).
  const port: CheckDeps['port'] = {
    run: (request) => {
      if (paused) {
        paused = false;
        report({ type: 'checkPaused', checkId, paused: false });
      }
      return deps.port.run(request);
    },
  };

  const inner: CheckDeps = { ...deps, port, report, untilNotLoading };

  const finish = (end: CheckEnd): CheckEnd => {
    report({ type: 'checkEnded', checkId });
    return end;
  };

  let lastYield = 0;
  try {
    lastYield = deps.clock();
  } catch {
    fault();
  }
  const yieldIfDue = async (): Promise<void> => {
    try {
      if (deps.clock() - lastYield >= YIELD_INTERVAL_MS) {
        await deps.yieldToPage();
        lastYield = deps.clock();
      }
    } catch {
      fault();
    }
  };

  // One rule's turn. Every exception in it stays in it.
  const turn = async (rule: Rule): ReturnType<typeof checkRule> => {
    let counts: Readonly<RunCounts> | undefined;
    try {
      if (!deps.isCurrent(rule.id, rule.revision)) return 'stale';
      report({ type: 'ruleStarted', checkId, id: rule.id });
      return await checkRule(inner, rule, (c) => {
        counts = c;
      });
    } catch {
      fault();
      return internalResult(rule, counts);
    }
  };

  for (const rule of list) {
    if (!checkCurrent()) return finish('stale');
    const result = await turn(rule);
    if (result === 'engineFailed') return finish('engineFailed');
    if (!checkCurrent()) return finish('stale');
    if (result !== 'stale' && ruleCurrent(rule)) {
      report({ type: 'ruleChecked', checkId, id: rule.id, revision: rule.revision, result });
    }
    await yieldIfDue();
  }
  if (!checkCurrent()) return finish('stale');
  return finish('finished');
}
