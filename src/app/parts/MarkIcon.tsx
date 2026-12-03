// The mark: an inline ghost drawing with no external reference and no xmlns attribute. It is the
// same drawing as public/favicon.svg (path data, circles and colours), checked by pageIcons.test.ts.

export interface MarkIconProps {
  title?: string;
}

export function MarkIcon({ title }: MarkIconProps): React.JSX.Element {
  const named = title !== undefined;
  return (
    <svg
      className="mark-icon"
      viewBox="0 0 32 32"
      width="28"
      height="28"
      role={named ? 'img' : undefined}
      aria-label={named ? title : undefined}
      aria-hidden={named ? undefined : 'true'}
      focusable="false"
    >
      <path className="mark-body" fill="#b3261e" d="M5 28 V14 A11 11 0 0 1 27 14 V28 L22.5 25 L19 28 L16 25 L13 28 L9.5 25 Z" />
      <circle className="mark-eye" fill="#ffffff" cx="12" cy="14" r="2" />
      <circle className="mark-eye" fill="#ffffff" cx="20" cy="14" r="2" />
    </svg>
  );
}
