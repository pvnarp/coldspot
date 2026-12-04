// The loaded workbook's file name (spec 1, Requirement 1.4) as the line inside a Screen's first card,
// under its heading, as in the Mock's `.wbline`. The App provides the name through `FileNameContext`
// and gives null where no name shows (the Landing, and a workbook with no formulas). A Screen
// rendered alone, as the unit tests do, has no provider and so draws nothing.
//
// Strict review round 1 (delta 4.3): the App may also provide a muted detail (sheet and formula cell
// count) and a Step 1 action through `FileExtrasContext`. A Screen that asks for `withChange` then shows
// the detail and a "Change" link beside the name. The file-name element keeps its exact text and class.

import { createContext, useContext } from 'react';

export const FileNameContext = createContext<string | null>(null);

export interface FileExtras {
  /** "Tracker, 189 formula cells". */
  detail: string | null;
  /** Goes to Step 1. */
  onChange: (() => void) | null;
}

export const FileExtrasContext = createContext<FileExtras>({ detail: null, onChange: null });

export interface FileLineProps {
  /** Shows the detail and the "Change" link when the App provides them. */
  withChange?: boolean;
  /** Keeps the name in the page's sans font. Step 2 uses it, because a first use of mono there fetches a font file. */
  plain?: boolean;
}

export function FileLine({ withChange = false, plain = false }: FileLineProps): React.JSX.Element | null {
  const name = useContext(FileNameContext);
  const extras = useContext(FileExtrasContext);
  if (name === null) return null;
  const nameLine = (
    <p className={`workbook-name file-line${plain ? ' file-line-plain' : ''}`} data-workbook>
      {name}
    </p>
  );
  if (!withChange || (extras.detail === null && extras.onChange === null)) return nameLine;
  return (
    <div className="file-row">
      {nameLine}
      {extras.detail === null ? null : <span className="file-detail" data-workbook>{extras.detail}</span>}
      {extras.onChange === null ? null : (
        <button type="button" className="link-button file-change" onClick={extras.onChange}>
          Change
        </button>
      )}
    </div>
  );
}
