// The File_Problem (spec 3, Requirement 4, criterion 6): the problem first, then the Suggested_Fix,
// and one Heat_Button that opens the file picker owned by the parent. `embedded` drops the button
// (the Recheck_Row has its own).

import type { Problem } from '../guided/screenTypes';
import { HeatButton } from '../parts/HeatButton';

export interface FileProblemProps {
  problem: Problem;
  onChoose(): void;
  embedded?: boolean;
}

export function FileProblem({ problem, onChoose, embedded = false }: FileProblemProps): React.JSX.Element {
  return (
    <div className="file-problem" role="alert">
      <p className="file-problem-text">{`${problem.text} ${problem.fix}`}</p>
      {embedded ? null : <HeatButton label="Choose another file" onClick={onChoose} />}
    </div>
  );
}
