// The Macros_Warning (spec 3, Requirement 4, criterion 3): a notice, not a File_Problem, so it has
// no alert role and no button. `text` is the spec 1 macros notice from the Findings.
// Spec cold-read-design, Requirement 33, C3: drawn as the Mock's `.problem.info` panel, with the "i"
// tile drawn by CSS. The text stays one text node, as the tests and the browser tests read it.

import { macrosWarningText } from '../guided/problems';

export interface MacrosWarningProps {
  text: string;
}

export function MacrosWarning({ text }: MacrosWarningProps): React.JSX.Element {
  return (
    <div className="macros-warning problem info">
      <span className="pi" aria-hidden="true" />
      <p className="pt todo">{macrosWarningText(text)}</p>
    </div>
  );
}
