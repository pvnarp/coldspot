import type { WorkbookSummary as Summary } from '../model/summary';
import type { SheetVisibility } from '../model/workbook';

export interface WorkbookSummaryProps {
  summary: Summary;
}

function visibilityMark(visibility: SheetVisibility): string {
  switch (visibility) {
    case 'visible':
      return '';
    case 'hidden':
      return ' (hidden)';
    case 'veryHidden':
      return ' (very hidden)';
  }
}

// File name, sheet names with hidden sheets marked, and the formula cell count per sheet (1.4).
// The count comes from the summary as it is: an array formula is already counted once there.
export function WorkbookSummary({ summary }: WorkbookSummaryProps): React.JSX.Element {
  return (
    <section aria-label="Workbook summary">
      <h2>{summary.fileName}</h2>
      <ul>
        {summary.sheets.map((sheet, index) => (
          <li key={index}>
            {sheet.name}
            {visibilityMark(sheet.visibility)}: {sheet.formulaCellCount}{' '}
            {sheet.formulaCellCount === 1 ? 'formula cell' : 'formula cells'}
          </li>
        ))}
      </ul>
    </section>
  );
}
