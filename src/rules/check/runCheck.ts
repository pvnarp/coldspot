// The Check: every rule in order, with progress events (tasks 18.1 and 18.2; design, "Check of one
// rule", Decisions R1 and R10, and the error table).
//
// Rules run one after another in the order given. The result of one rule (Not_Run, Can't_Test or
// Broken) never stops the next. There is no cancel. The list is copied at the start, so a rule added
// during a Check is not part of it. Yielding to the page happens in `CheckContext.send` (task 13.4).
//
// Task 18.2 adds:
// - Stale work. `checkRule` answers `stale` when `isCurrent` turned false. A stale rule is dropped
//   and the Check goes on. `CheckDeps` has no workbook key, so a replaced workbook is read as
//   "no rule of the list is current any more" (a replaced workbook clears every rule): the Check
//   then ends with `stale`, sends nothing more and reports nothing more but `checkEnded`.
// - Pause. While a file opens (`phase` is loading), `send` waits on `untilNotLoading`. This module
//   wraps that function so the wait is reported as `checkPaused` true, then false. A wait counts as
//   a pause when the promise is not already settled when asked. After the wait `send` reads
//   `isCurrent`, so a new workbook ends the Check and a rejected open resumes it.
// - Engine failure. The Check ends with `engineFailed` and the failing rule reports no result.
// - Exceptions. An unexpected exception gives the rule Not_Run with `{ internal: true }`, one
//   `logFault` record of the category and code only, and the Check goes on. This is the only
//   `safeLog` call site in `src/rules`. The error object is never read, so its text cannot reach
//   the log or a result.
// - Late reports. Nothing is reported after `checkEnded`.

import { logFault } from '../../log/safeLog';
import type { Rule, RuleResult } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, CheckEnd, CheckEvent } from './context';

type Paused = 'waiting';

function internalResult(rule: Rule): RuleResult {
  return {
    ruleId: rule.id,
    revision: rule.revision,
    status: 'notRun',
    scenariosTried: 0,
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
    const wait = deps.untilNotLoading();
    const first = await Promise.race<void | Paused>([wait, Promise.resolve<Paused>('waiting')]);
    if (first !== 'waiting') return;
    report({ type: 'checkPaused', checkId, paused: true });
    await wait;
    report({ type: 'checkPaused', checkId, paused: false });
  };

  const inner: CheckDeps = { ...deps, report, untilNotLoading };

  const finish = (end: CheckEnd): CheckEnd => {
    report({ type: 'checkEnded', checkId });
    return end;
  };

  const anyCurrent = (): boolean => list.some((r) => deps.isCurrent(r.id, r.revision));

  for (const rule of list) {
    if (!deps.isCurrent(rule.id, rule.revision)) {
      if (!anyCurrent()) return finish('stale');
      continue;
    }
    report({ type: 'ruleStarted', checkId, id: rule.id });

    let result: Awaited<ReturnType<typeof checkRule>>;
    try {
      result = await checkRule(inner, rule);
    } catch {
      logFault({ category: 'rules', code: 'rules_exception' });
      result = internalResult(rule);
    }

    if (result === 'engineFailed') return finish('engineFailed');
    if (result === 'stale' || !deps.isCurrent(rule.id, rule.revision)) {
      if (!anyCurrent()) return finish('stale');
      continue;
    }
    report({ type: 'ruleChecked', checkId, id: rule.id, revision: rule.revision, result });
  }
  return finish('finished');
}
