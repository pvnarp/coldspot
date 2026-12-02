// The Verdict_Chip: a text label and one shape per verdict, so no verdict depends on colour alone
// (spec 3, Requirement 16, criterion 4). The svg has no xmlns attribute and no external reference.

import type { Verdict } from '../guided/screenTypes';

export interface VerdictChipProps {
  verdict: Verdict;
  text: string;
}

function Shape({ verdict }: { verdict: Verdict }): React.JSX.Element {
  switch (verdict) {
    case 'broken':
      // A cross in a diamond.
      return (
        <>
          <path d="M8 1 L15 8 L8 15 L1 8 Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.5 5.5 L10.5 10.5 M10.5 5.5 L5.5 10.5" stroke="currentColor" strokeWidth="1.5" />
        </>
      );
    case 'holds':
      // A tick in a circle.
      return (
        <>
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M4.5 8.5 L7 11 L11.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </>
      );
    case 'cant_test':
      // A slash in a square.
      return (
        <>
          <rect x="1.5" y="1.5" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M11 4.5 L5 11.5" stroke="currentColor" strokeWidth="1.5" />
        </>
      );
    case 'needs_fix':
      // A bar in a triangle.
      return (
        <>
          <path d="M8 1.5 L15 14 L1 14 Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 6 L8 10.5" stroke="currentColor" strokeWidth="1.5" />
        </>
      );
    case 'not_checked':
      // An empty circle.
      return <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 2" />;
  }
}

export function VerdictChip({ verdict, text }: VerdictChipProps): React.JSX.Element {
  return (
    <span className={`verdict-chip verdict-${verdict.replace('_', '-')}`}>
      <svg className="verdict-shape" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <Shape verdict={verdict} />
      </svg>
      <span className="verdict-text">{text}</span>
    </span>
  );
}
