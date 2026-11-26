// The Check: every rule in order, with progress events (task 18.1; design, "Check of one rule" and
// Decision R1).
//
// Rules run one after another in the order given. The result of one rule (Not_Run, Can't_Test or
// Broken) never stops the next. There is no cancel. The list is copied at the start, so a rule added
// during a Check is not part of it. Yielding to the page happens in `CheckContext.send` (task 13.4).
//
// Limit: stale results, pause, engine failure handling beyond ending the Check, and exceptions are
// task 18.2. Here a rule that comes back `stale` is skipped without a result, and `engineFailed`
// ends the Check.

import type { Rule } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, CheckEnd } from './context';

export async function runCheck(deps: CheckDeps, rules: readonly Rule[]): Promise<CheckEnd> {
  const list = [...rules];
  const { checkId } = deps;
  for (const rule of list) {
    deps.report({ type: 'ruleStarted', checkId, id: rule.id });
    const result = await checkRule(deps, rule);
    if (result === 'engineFailed') {
      deps.report({ type: 'checkEnded', checkId });
      return 'engineFailed';
    }
    if (result === 'stale') continue;
    deps.report({ type: 'ruleChecked', checkId, id: rule.id, revision: rule.revision, result });
  }
  deps.report({ type: 'checkEnded', checkId });
  return 'finished';
}
