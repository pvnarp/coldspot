// The Fix_Hints with their guard record wired (guided-check-ui task 10.1; design error table, "A reason
// code with no table entry"). `hintsFor` is pure and src/rules may not import safeLog, so the page
// calls this wrapper. One call writes at most one record, however many issues have a code outside the
// union, and the record holds no workbook text.

import { logFixHintMissing } from '../log/safeLog';
import { hintsFor, type FixHint } from '../rules/view/fixHints';
import type { BindingIssue } from '../rules/types';

export function hintsForLogged(
  issues: readonly BindingIssue[],
  names: Readonly<Record<string, string>>,
): FixHint[] {
  let logged = false;
  return hintsFor(issues, names, () => {
    if (logged) return;
    logged = true;
    logFixHintMissing();
  });
}
