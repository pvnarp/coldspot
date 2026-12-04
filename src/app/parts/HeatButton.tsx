// The one strongest-coloured button of a Screen (spec 3, Requirement 16, criterion 3). It holds no logic.
// `icon` is decoration drawn before the label (spec cold-read-design, Requirement 34, criterion 15);
// the accessible name stays the label.

export interface HeatButtonProps {
  label: string;
  onClick(): void;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export function HeatButton({ label, onClick, disabled = false, icon }: HeatButtonProps): React.JSX.Element {
  return (
    <button type="button" className="heat-button btn heat" data-heat="true" onClick={onClick} disabled={disabled}>
      {icon === undefined ? null : (
        <span className="btn-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {label}
    </button>
  );
}
