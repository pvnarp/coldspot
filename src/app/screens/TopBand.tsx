// The Top_Band (spec 3, Requirement 1, criterion 1): the mark, the name, the Step_Track and, on the
// Landing only, the Run_Sample_Button. The caller leaves `runSample` out on every other Screen.

import { HeatButton } from '../parts/HeatButton';
import { MarkIcon } from '../parts/MarkIcon';
import type { StepInfo, StepNumber } from '../guided/stepTrack';
import { StepTrack } from './StepTrack';

export interface TopBandProps {
  steps: StepInfo[];
  onStep(step: StepNumber): void;
  /** `heat` false makes it a plain button, when the Screen's one Heat_Button is elsewhere (Requirement 16.3). */
  runSample?: { onRun(): void; disabled: boolean; heat?: boolean };
}

export function TopBand({ steps, onStep, runSample }: TopBandProps): React.JSX.Element {
  return (
    <header className="top-band">
      <div className="top-band-brand">
        <MarkIcon />
        <span className="top-band-name">Coldspot</span>
      </div>
      <StepTrack steps={steps} onStep={onStep} />
      {runSample === undefined ? null : runSample.heat === false ? (
        <button type="button" className="run-sample-plain" onClick={runSample.onRun} disabled={runSample.disabled}>
          Run the sample
        </button>
      ) : (
        <HeatButton label="Run the sample" onClick={runSample.onRun} disabled={runSample.disabled} />
      )}
    </header>
  );
}
