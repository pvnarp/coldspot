// The verdict card of the Mock's `verdictCard` (spec cold-read-design, Requirement 34, criteria 1 and
// 3; Requirement 36, criterion 1): the ghost tile (above the text at phone width), the sentence with
// each cell address as a mono ref chip, a small line, and under them the file line. The Overview makes
// the sentence its h1. The Results_View keeps its h1 "Findings" for screen readers, visually hidden,
// and the sentence is a paragraph. The Detail and All clear screens do not use this card.

import { FileLine } from './FileLine';
import { RefText } from './RefText';

export interface VerdictCardProps {
  /** The sentence, built from real data. */
  sentence: string;
  /** The small line under it (the rule kind's short "means" line, else the rule text), or null. */
  small: string | null;
  /** When set, an h1 with this text sits above the sentence, visually hidden, and the sentence is a paragraph. */
  label?: string;
  children?: React.ReactNode;
}

export function VerdictCard({ sentence, small, label, children }: VerdictCardProps): React.JSX.Element {
  return (
    <div className="screen-card screen-card-lead">
      {children}
      <div className="overview-summary verdict-box">
        {label === undefined ? (
          <h1 className="verdict-big" data-workbook>
            <RefText text={sentence} />
          </h1>
        ) : (
          <>
            <h1 className="verdict-label">{label}</h1>
            <p className="verdict-big" data-workbook>
              <RefText text={sentence} />
            </p>
          </>
        )}
        {small === null ? null : (
          <p className="verdict-small" data-workbook>
            <RefText text={small} />
          </p>
        )}
      </div>
      <FileLine withChange />
    </div>
  );
}
