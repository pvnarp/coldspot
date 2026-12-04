// The Checking_Screen, Step 3 (spec 3, Requirement 8 and design, "Step 3"). It shows the heading,
// the progress text, the running rule, a `progress` element and the Probe_Budget line. It has no
// button of any kind: no Heat_Button and no way to stop the Check (spec 2 criterion 6.10). The
// polite live region holds only the progress text, so it changes once for each rule finished. With
// `reduced` set the markup has no spinner element at all; the stylesheets hold all motion.

import { groupThousands } from '../../rules/number/plain';
import { FileLine } from '../parts/FileLine';

/** The 21 width classes of the 5 point step scale, written out so each one is a plain class name. */
const METER_CLASS: readonly string[] = [
  'meter-w-0', 'meter-w-5', 'meter-w-10', 'meter-w-15', 'meter-w-20', 'meter-w-25', 'meter-w-30',
  'meter-w-35', 'meter-w-40', 'meter-w-45', 'meter-w-50', 'meter-w-55', 'meter-w-60', 'meter-w-65',
  'meter-w-70', 'meter-w-75', 'meter-w-80', 'meter-w-85', 'meter-w-90', 'meter-w-95', 'meter-w-100',
];

export interface CheckingScreenProps {
  finished: number;
  total: number;
  /** The Rule_Sentence of the running rule, "Rule {id}" when its binding does not resolve, or null when none runs. */
  runningSentence: string | null;
  /** The Probe_Budget of each rule. */
  budget: number;
  /** True while Reduced_Motion is set. */
  reduced: boolean;
  /** Scenarios tried by the rules finished so far (Requirement 30.9). Default 0. */
  triedDone?: number;
  /** Scenarios tried so far by the running rule. Default 0. */
  ruleTried?: number;
}

/** The fill of the meter, 0 to 100, as the share of the Check done with the running rule counted by its scenarios. */
export function meterPercent(finished: number, total: number, ruleTried: number, budget: number): number {
  if (total < 1) return 0;
  const part = budget > 0 ? Math.min(1, Math.max(0, ruleTried / budget)) : 0;
  const share = Math.min(1, Math.max(0, (finished + (finished < total ? part : 0)) / total));
  return share * 100;
}

/** The class step: 0 to 100 in steps of 5. A fill above 0 shows at least 5, and one below 100 shows at most 95. */
export function meterStep(percent: number): number {
  if (percent <= 0) return 0;
  if (percent >= 100) return 100;
  return Math.min(95, Math.max(5, Math.round(percent / 5) * 5));
}

export function CheckingScreen({
  finished,
  total,
  runningSentence,
  budget,
  reduced,
  triedDone = 0,
  ruleTried = 0,
}: CheckingScreenProps): React.JSX.Element {
  const percent = meterPercent(finished, total, ruleTried, budget);
  const step = meterStep(percent);
  const allowed = Math.max(total, 1) * budget;
  const tried = Math.min(triedDone + ruleTried, allowed);
  return (
    <div className="screen-checking">
      <h1>Checking your rules</h1>
      <FileLine />
      {reduced ? null : <span className="checking-spinner" aria-hidden="true" />}
      <p className="checking-progress-text" aria-live="polite">
        {`${finished} of ${total} rules`}
      </p>
      {runningSentence === null ? null : <p className="checking-running">Checking: <span data-workbook>{runningSentence}</span></p>}
      <div className="bignum">
        <span className="n">{groupThousands(String(tried))}</span>
        <span className="of">{`of ${groupThousands(String(allowed))} scenarios run`}</span>
      </div>
      <div
        className="bigmeter"
        role="progressbar"
        aria-label="Check progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={step}
      >
        <i className={METER_CLASS[step / 5] ?? METER_CLASS[0]} />
      </div>
      <progress className="checking-bar" value={finished} max={Math.max(total, 1)} aria-hidden="true" />
      <p className="checking-budget">{`Coldspot tries up to ${groupThousands(String(budget))} scenarios for each rule.`}</p>
    </div>
  );
}
