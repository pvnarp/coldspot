// The Top_Band (spec 3, Requirement 1, criterion 1): the mark, the name, the Step_Track and, on the
// Landing only, the Run_Sample_Button. The caller leaves `runSample` out on every other Screen.
// Cold Read (task 3.1): wrappers for the band row and the call to action, and the Step_Track line,
// which is decoration only. On the Landing the hero stays in <main> (e2e/lockdown.spec.ts waits for
// `main h1`), and coldBase.css paints the band behind it (design.md, "The hero in the band", option B).

import { HeatButton } from '../parts/HeatButton';
import { MarkIcon } from '../parts/MarkIcon';
import type { StepInfo, StepNumber } from '../guided/stepTrack';
import { StepTrack } from './StepTrack';

export interface TopBandProps {
  steps: StepInfo[];
  onStep(step: StepNumber): void;
  /** `heat` false makes it a plain button, when the Screen's one Heat_Button is elsewhere (Requirement 16.3). */
  runSample?: { onRun(): void; disabled: boolean; heat?: boolean };
  /** The small line under a Step name: the file name for Step 1, the rule count for Step 2. */
  lines?: Partial<Record<StepNumber, string>>;
  /** Shows "Use my own workbook", a button that clicks the Landing's file input. `busy` disables it. */
  ownWorkbook?: { inputId: string; busy: boolean };
}

export function TopBand({ steps, onStep, runSample, lines, ownWorkbook }: TopBandProps): React.JSX.Element {
  const at = steps.find((info) => info.current)?.step ?? 1;
  return (
    <header className="top-band cold-band">
      <div className="band-row">
        <div className="top-band-brand">
          <button type="button" className="brand-link" aria-label="Coldspot, back to start" onClick={() => onStep(1)}>
            <span className="brand-mark">
              <MarkIcon />
            </span>
            <span className="top-band-name">Coldspot</span>
          </button>
          <span className="runs-pill band-pill">Runs in your browser</span>
        </div>
      </div>
      {runSample === undefined ? null : (
        <div className="band-cta">
          {runSample.heat === false ? (
            <button type="button" className="run-sample-plain btn quiet" onClick={runSample.onRun} disabled={runSample.disabled}>
              Run the sample
            </button>
          ) : (
            <HeatButton label="Run the sample" onClick={runSample.onRun} disabled={runSample.disabled} />
          )}
          {ownWorkbook === undefined ? null : (
            <button
              type="button"
              className="btn onband"
              disabled={ownWorkbook.busy}
              onClick={() => document.getElementById(ownWorkbook.inputId)?.click()}
            >
              Use my own workbook
            </button>
          )}
        </div>
      )}
      <StepTrack steps={steps} onStep={onStep} lines={lines ?? {}} />
      <div className="step-line" aria-hidden="true">
        <i className={at === 1 ? 'at1' : at === 2 ? 'at2' : 'at3'} />
      </div>
    </header>
  );
}
