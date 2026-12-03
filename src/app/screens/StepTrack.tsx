// The Step_Track (spec 3, Requirement 1). It shows the output of `stepsFor`. No state depends on
// colour alone: the current Step carries aria-current="step" and the text "current", a done Step
// carries the text "done", and an unavailable Step is plain text with no button.

import type { StepInfo, StepNumber } from '../guided/stepTrack';

export interface StepTrackProps {
  steps: StepInfo[];
  onStep(step: StepNumber): void;
}

/** The Step name without its number, for "Step {n} of 3: {name}". */
function nameOf(info: StepInfo): string {
  return info.label.slice(2);
}

export function StepTrack({ steps, onStep }: StepTrackProps): React.JSX.Element {
  const current = steps.find((info) => info.current);
  return (
    <nav className="step-track" aria-label="Steps">
      <ol className="step-list">
        {steps.map((info) => {
          const cls = `step-item${info.current ? ' step-current' : ''}${info.available ? '' : ' step-unavailable'}`;
          const marks = (
            <span className="step-text">
              <span className="step-label">{info.label}</span>
              {info.current ? <><span className="step-sep">,</span>{" "}<span className="step-mark">current</span></> : null}
              {info.done ? <><span className="step-sep">,</span>{" "}<span className="step-mark">done</span></> : null}
            </span>
          );
          return (
            <li key={info.step} className={cls}>
              {info.available ? (
                <button
                  type="button"
                  className="step-button"
                  aria-current={info.current ? 'step' : undefined}
                  onClick={() => onStep(info.step)}
                >
                  {marks}
                </button>
              ) : (
                <span className="step-plain" aria-current={info.current ? 'step' : undefined}>
                  {marks}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {current === undefined ? null : (
        <p className="step-phone">{`Step ${current.step} of 3: ${nameOf(current)}`}</p>
      )}
    </nav>
  );
}
