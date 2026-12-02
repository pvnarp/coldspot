// A ghost drawn inline, with a name for assistive tech. A text label always sits beside it (spec 3,
// Requirement 10, criterion 10). No xmlns attribute and no external reference.

export interface GhostMarkerProps {
  name: string;
  size?: 'tile' | 'inline';
}

export function GhostMarker({ name, size = 'inline' }: GhostMarkerProps): React.JSX.Element {
  return (
    <svg className={`ghost-marker ghost-${size}`} viewBox="0 0 16 16" role="img" aria-label={name} focusable="false">
      <path
        d="M3 14 V7 A5 5 0 0 1 13 7 V14 L11 12.5 L9.5 14 L8 12.5 L6.5 14 L5 12.5 Z"
        fill="currentColor"
      />
      <circle className="ghost-eye" cx="6" cy="7" r="1.1" />
      <circle className="ghost-eye" cx="10" cy="7" r="1.1" />
    </svg>
  );
}
