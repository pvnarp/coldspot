// The Macros_Warning (spec 3, Requirement 4, criterion 3): a notice, not a File_Problem, so it has
// no alert role and no button. `text` is the spec 1 macros notice from the Findings.

import { macrosWarningText } from '../guided/problems';

export interface MacrosWarningProps {
  text: string;
}

export function MacrosWarning({ text }: MacrosWarningProps): React.JSX.Element {
  return <p className="macros-warning">{macrosWarningText(text)}</p>;
}
