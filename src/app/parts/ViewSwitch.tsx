// The View_Switch (spec 3, Requirement 10, criterion 3): two native buttons, "Overview" and
// "Findings". The current one carries `aria-current="true"` and the text "(current)", so it does not
// depend on colour. Native buttons work by keyboard.
// Strict review round 1 (delta 4.4): "(current)" is visually hidden text (the fill shows the state), and
// the Findings button can show a count in a lighter weight. The count is `aria-hidden`, so the button's
// name stays "Findings".

export type View = 'overview' | 'findings';

export interface ViewSwitchProps {
  current: View;
  onChoose(view: View): void;
  /** The number of rules with a result, shown beside "Findings". */
  count?: number;
}

const VIEWS: readonly { view: View; label: string }[] = [
  { view: 'overview', label: 'Overview' },
  { view: 'findings', label: 'Findings' },
];

export function ViewSwitch({ current, onChoose, count }: ViewSwitchProps): React.JSX.Element {
  return (
    <div className="view-switch vswitch">
      {VIEWS.map(({ view, label }) => {
        const tally =
          view === 'findings' && count !== undefined && count > 0 ? (
            <span className="view-switch-count" aria-hidden="true">{count}</span>
          ) : null;
        return view === current ? (
          <button key={view} type="button" className="view-switch-button view-switch-current" aria-current="true" onClick={() => onChoose(view)}>
            {label}
            <span className="view-switch-mark"> (current)</span>
            {tally}
          </button>
        ) : (
          <button key={view} type="button" className="view-switch-button" onClick={() => onChoose(view)}>
            {label}
            {tally}
          </button>
        );
      })}
    </div>
  );
}
