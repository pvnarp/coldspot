// The Checking_Screen, Step 3 (spec 3, Requirement 8 and design, "Step 3"; spec cold-read-design,
// Requirement 34, criteria 16 and 17). Visually it shows the heading, the file line, the big count, the
// meter and one hint line that names the running rule. The "n of m rules" line (the one polite live
// region) and the Probe_Budget line stay in the page, visually hidden. It has no button of any kind:
// no Heat_Button and no way to stop the Check (spec 2 criterion 6.10). The count line reads
// "{n} of {m} scenarios run", where m is the sum of the planned runs of the rules (the real total a
// whole check sends) and n is the runs answered. With `reduced` set the markup has no spinner element at
// all; the stylesheets hold all motion.

import { groupThousands } from '../../rules/number/plain';
import { FileLine } from '../parts/FileLine';
import { RefText } from '../parts/RefText';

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
  /** The Probe_Budget of each rule (the most a rule may send). */
  budget: number;
  /** The sum of the planned runs of the rules being checked: the second number of the count line. */
  planned: number;
  /** True while Reduced_Motion is set. */
  reduced: boolean;
  /** Scenarios tried by the rules finished so far (Requirement 30.9). Default 0. */
  triedDone?: number;
  /** Scenarios tried so far by the running rule. Default 0. */
  ruleTried?: number;
}

/**
 * The fill of the meter, 0 to 100: the share of the planned runs that were answered. A Check whose
 * rules have all finished reads 100, because a rule that breaks may end before its plan.
 */
export function meterPercent(finished: number, total: number, tried: number, planned: number): number {
  if (total < 1) return 0;
  if (finished >= total) return 100;
  if (planned <= 0) return 0;
  return Math.min(1, Math.max(0, tried / planned)) * 100;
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
  planned,
  reduced,
  triedDone = 0,
  ruleTried = 0,
}: CheckingScreenProps): React.JSX.Element {
  const tried = Math.min(triedDone + ruleTried, Math.max(planned, 0));
  const step = meterStep(meterPercent(finished, total, tried, planned));
  return (
    <div className="screen-checking">
      <h1>Checking your rules</h1>
      <FileLine />
      {reduced ? null : <span className="checking-spinner" aria-hidden="true" />}
      <p className="checking-progress-text" aria-live="polite">
        {`${finished} of ${total} rules`}
      </p>
      <div className="bignum">
        <span className="n">{groupThousands(String(tried))}</span>
        <span className="of">{`of ${groupThousands(String(Math.max(planned, 0)))} scenarios run`}</span>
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
      {runningSentence === null ? null : (
        <p className="checking-running hint">
          Checking: <span data-workbook><RefText text={runningSentence} /></span>
        </p>
      )}
      <progress className="checking-bar" value={finished} max={Math.max(total, 1)} aria-hidden="true" />
      <p className="checking-budget">{`Coldspot tries up to ${groupThousands(String(budget))} scenarios for each rule.`}</p>
    </div>
  );
}
