// The Tried_Strip (spec 3, Requirement 13, criterion 13): a Disclosure "What was tried", collapsed at
// the start. The sentence of spec 2 criterion 13.10 is printed by the Finding_Detail outside the strip.

import type { TriedView } from '../../rules/view/detailView';
import { Disclosure } from './Disclosure';

export function TriedStrip({ view }: { view: TriedView }): React.JSX.Element {
  return (
    <Disclosure label="What was tried">
      <p className="tried-heading">{view.heading}</p>
      {view.lines.length === 0 ? null : (
        <ul className="tried-lines">
          {view.lines.map((line) => (
            <li key={line} data-workbook>
              {line}
            </li>
          ))}
        </ul>
      )}
      {view.note === null ? null : <p className="tried-note">{view.note}</p>}
      <p className="tried-other">{view.other}</p>
    </Disclosure>
  );
}
