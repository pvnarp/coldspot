// The Step_Track (spec 3, Requirement 1). It shows the output of `stepsFor`. No state depends on
// colour alone: the current Step carries aria-current="step" and the text "current", a done Step
// carries the text "done", and an unavailable Step is plain text with no button.
// Cold Read (task 3.2): `data-no`, `data-name` and `data-line` feed the number circle, the name and
// the small line that CSS draws. The clipped `.step-text` stays the one DOM copy of the label.

import type { StepInfo, StepNumber } from '../guided/stepTrack';

export interface StepTrackProps {
  steps: StepInfo[];
  onStep(step: StepNumber): void;
  /** Optional small line for a Step. An absent entry sets no `data-line`. */
  lines?: Partial<Record<StepNumber, string>>;
}

/** The Step name without its number, for "Step {n} of 3: {name}". */
function nameOf(info: StepInfo): string {
  return info.label.slice(2);
}

export function StepTrack({ steps, onStep, lines = {} }: StepTrackProps): React.JSX.Element {
  const current = steps.find((info) => info.current);
  return (
    <nav className="step-track" aria-label="Steps">
      <ol className="step-list">
        {steps.map((info) => {
          const cls = `step-item${info.current ? ' step-current' : ''}${info.done ? ' step-done' : ''}${info.available ? '' : ' step-unavailable'}`;
          const line = lines[info.step];
          const marks = (
            <span className="step-text">
              <span className="step-label">{info.label}</span>
              {info.current ? <><span className="step-sep">,</span>{" "}<span className="step-mark">current</span></> : null}
              {info.done ? <><span className="step-sep">,</span>{" "}<span className="step-mark">done</span></> : null}
            </span>
          );
          const data = { 'data-no': String(info.step), 'data-name': nameOf(info) };
          return (
            <li key={info.step} className={cls} {...(line === undefined || line === '' ? {} : { 'data-line': line, 'data-workbook': '' })}>
              {info.available ? (
                <button
                  type="button"
                  className="step-button"
                  aria-current={info.current ? 'step' : undefined}
                  onClick={() => onStep(info.step)}
                  {...data}
                >
                  {marks}
                </button>
              ) : (
                <span className="step-plain" aria-current={info.current ? 'step' : undefined} {...data}>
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
