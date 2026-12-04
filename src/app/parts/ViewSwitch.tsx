// The View_Switch (spec 3, Requirement 10, criterion 3): two native buttons, "Overview" and
// "Findings". The current one carries `aria-current="true"` and the text "(current)", so it does not
// depend on colour. Native buttons work by keyboard.

export type View = 'overview' | 'findings';

export interface ViewSwitchProps {
  current: View;
  onChoose(view: View): void;
}

const VIEWS: readonly { view: View; label: string }[] = [
  { view: 'overview', label: 'Overview' },
  { view: 'findings', label: 'Findings' },
];

export function ViewSwitch({ current, onChoose }: ViewSwitchProps): React.JSX.Element {
  return (
    <div className="view-switch vswitch">
      {VIEWS.map(({ view, label }) =>
        view === current ? (
          <button key={view} type="button" className="view-switch-button view-switch-current" aria-current="true" onClick={() => onChoose(view)}>
            {label}
            <span className="view-switch-mark"> (current)</span>
          </button>
        ) : (
          <button key={view} type="button" className="view-switch-button" onClick={() => onChoose(view)}>
            {label}
          </button>
        ),
      )}
    </div>
  );
}
