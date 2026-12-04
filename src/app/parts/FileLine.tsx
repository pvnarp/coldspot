// The loaded workbook's file name (spec 1, Requirement 1.4) as the line inside a Screen's first card,
// under its heading, as in the Mock's `.wbline`. The App provides the name through `FileNameContext`
// and gives null where no name shows (the Landing, and a workbook with no formulas). A Screen
// rendered alone, as the unit tests do, has no provider and so draws nothing.

import { createContext, useContext } from 'react';

export const FileNameContext = createContext<string | null>(null);

export function FileLine(): React.JSX.Element | null {
  const name = useContext(FileNameContext);
  if (name === null) return null;
  return (
    <p className="workbook-name file-line" data-workbook>
      {name}
    </p>
  );
}
