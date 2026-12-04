// The label of a figure box (Expected, Actual, Off by) in a finding card or the Finding_Detail
// (cold-read-design, task group 24, Requirement 36, criterion 8). The long labels of the Offsetting_Pair
// rule ("pay before the refund", "pay after the refund and rebooking") read as the Mock's short
// "Expected" and "Actual" on screen. The full label stays in the page for assistive technology and for
// tests, visually hidden, so the box keeps its full name.

import { REFUND_NAMES } from '../../rules/view/whyLine';

const SHORT: Readonly<Record<string, string>> = {
  [REFUND_NAMES.before]: 'Expected',
  [REFUND_NAMES.after]: 'Actual',
};

/** The short label for a long figure label, or null when the label is already short. */
export function shortFigureLabel(label: string): string | null {
  return SHORT[label.toLowerCase()] ?? null;
}

export function FigureLabel({ label }: { label: string }): React.JSX.Element {
  const short = shortFigureLabel(label);
  if (short === null) return <>{label}</>;
  return (
    <>
      <span aria-hidden="true">{short}</span>
      <span className="vh">{label}</span>
    </>
  );
}
