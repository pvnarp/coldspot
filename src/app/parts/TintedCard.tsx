// A card set on one of the five Tints (spec 3, Requirement 16, criterion 2). The class is
// `tint-{tint}` with the underscores of the prop values, as the design says and as `screens.css`
// has it: `tint-cant_test` and `tint-needs_fix`. Only the Design_Tokens keep hyphens.

import type { ReactNode } from 'react';

export type Tint = 'neutral' | 'broken' | 'holds' | 'cant_test' | 'needs_fix';

export interface TintedCardProps {
  tint: Tint;
  heading?: string;
  /** An extra class for the card, such as `loop` (cold-read-design, task 17.11). */
  extraClass?: string;
  children?: ReactNode;
}

export function TintedCard({ tint, heading, extraClass, children }: TintedCardProps): React.JSX.Element {
  return (
    <section className={`card tint-${tint}${extraClass === undefined ? '' : ` ${extraClass}`}`}>
      {heading === undefined ? null : <h2 className="card-heading">{heading}</h2>}
      {children}
    </section>
  );
}
