// The Top_Band (spec 3, Requirement 1, criterion 1): the mark, the name, the Step_Track and, on the
// Landing only, the Run_Sample_Button. The caller leaves `runSample` out on every other Screen.

import { HeatButton } from '../parts/HeatButton';
import { MarkIcon } from '../parts/MarkIcon';
import type { StepInfo, StepNumber } from '../guided/stepTrack';
import { StepTrack } from './StepTrack';

export interface TopBandProps {
  steps: StepInfo[];
  onStep(step: StepNumber): void;
  runSample?: { onRun(): void; disabled: boolean };
}

export function TopBand({ steps, onStep, runSample }: TopBandProps): React.JSX.Element {
  return (
    <header className="top-band">
      <div className="top-band-brand">
        <MarkIcon />
        <span className="top-band-name">Coldspot</span>
      </div>
      <StepTrack steps={steps} onStep={onStep} />
      {runSample === undefined ? null : (
        <HeatButton label="Run the sample" onClick={runSample.onRun} disabled={runSample.disabled} />
      )}
    </header>
  );
}
