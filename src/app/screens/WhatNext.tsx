// The "What next" card of the All_Clear_State (spec cold-read-design, Requirement 34, criterion 18),
// as the Mock's `allClear` builder: an h2, a line, and a foot row with the text button "Try another
// sample" on the left and the Heat_Button "Add a rule" on the right.

import { HeatButton } from '../parts/HeatButton';

export const WHAT_NEXT_LINE = 'Every rule you set held. Add a rule for another cell, or try another sample.';

export interface WhatNextProps {
  onAddRule(): void;
  onTryAnother(): void;
}

export function WhatNext({ onAddRule, onTryAnother }: WhatNextProps): React.JSX.Element {
  return (
    <section className="screen-card screen-card-body what-next" aria-label="Next">
      <h2>What next</h2>
      <p className="what-next-line">{WHAT_NEXT_LINE}</p>
      <div className="foot">
        <button type="button" className="link-button" onClick={onTryAnother}>
          Try another sample
        </button>
        <span className="btns">
          <HeatButton label="Add a rule" onClick={onAddRule} />
        </span>
      </div>
    </section>
  );
}
