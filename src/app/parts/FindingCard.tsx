// The evidence part of a finding card (cold-read-design, task 17.22, delta 5.1): the compare row
// (Expected, Actual, Off by) and the sheet preview. The header row of the card (the Broken pill, the
// cell chip and the link to the detail) is the existing verdict chip, cell line and link of the
// Results_View, laid out by CSS, so the text that tests read is unchanged.

import type { DetailView } from '../../rules/view/detailView';
import { FigureLabel } from './FigureLabel';
import { SheetPreview } from './SheetPreview';

export function FindingEvidence({ detail }: { detail: DetailView }): React.JSX.Element {
  return (
    <div className="finding-evidence">
      <dl className="finding-figures">
        <div className="finding-figure">
          <dt>
            <FigureLabel label={detail.expectedLabel} />
          </dt>
          <dd data-workbook>{detail.expected}</dd>
        </div>
        <div className="finding-figure finding-figure-actual">
          <dt>
            <FigureLabel label={detail.actualLabel} />
          </dt>
          <dd data-workbook>{detail.actual}</dd>
        </div>
        {detail.offBy === null ? null : (
          <div className="finding-figure">
            <dt>Off by</dt>
            <dd data-workbook>{detail.offBy}</dd>
          </div>
        )}
      </dl>
      <SheetPreview detail={detail} />
    </div>
  );
}
