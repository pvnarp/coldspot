// The one strongest-coloured button of a Screen (spec 3, Requirement 16, criterion 3). It holds no logic.

export interface HeatButtonProps {
  label: string;
  onClick(): void;
  disabled?: boolean;
}

export function HeatButton({ label, onClick, disabled = false }: HeatButtonProps): React.JSX.Element {
  return (
    <button type="button" className="heat-button btn heat" data-heat="true" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  );
}
