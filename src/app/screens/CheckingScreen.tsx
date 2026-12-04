// The Checking_Screen, Step 3 (spec 3, Requirement 8 and design, "Step 3"). It shows the heading,
// the progress text, the running rule, a `progress` element and the Probe_Budget line. It has no
// button of any kind: no Heat_Button and no way to stop the Check (spec 2 criterion 6.10). The
// polite live region holds only the progress text, so it changes once for each rule finished. With
// `reduced` set the markup has no spinner element at all; the stylesheets hold all motion.

import { groupThousands } from '../../rules/number/plain';
import { FileLine } from '../parts/FileLine';

export interface CheckingScreenProps {
  finished: number;
  total: number;
  /** The Rule_Sentence of the running rule, "Rule {id}" when its binding does not resolve, or null when none runs. */
  runningSentence: string | null;
  /** The Probe_Budget of each rule. */
  budget: number;
  /** True while Reduced_Motion is set. */
  reduced: boolean;
}

export function CheckingScreen({ finished, total, runningSentence, budget, reduced }: CheckingScreenProps): React.JSX.Element {
  return (
    <div className="screen-checking">
      <h1>Checking your rules</h1>
      <FileLine />
      {reduced ? null : <span className="checking-spinner" aria-hidden="true" />}
      <p className="checking-progress-text" aria-live="polite">
        {`${finished} of ${total} rules`}
      </p>
      {runningSentence === null ? null : <p className="checking-running">Checking: <span data-workbook>{runningSentence}</span></p>}
      <progress className="checking-bar" value={finished} max={Math.max(total, 1)} />
      <p className="checking-budget">{`Coldspot tries up to ${groupThousands(String(budget))} scenarios for each rule.`}</p>
    </div>
  );
}
