// The Recheck_Row (spec 3, Requirement 12, criteria 7, 11 and 13): the line that asks for the fixed
// file, the Drop_Zone in its `recheck` look, and the File_Problem of a rejected file beside it. While a
// recheck loads, the zone is disabled and shows "Reading your sheet". It holds no logic of its own.

import { DropZone } from '../DropZone';
import type { Problem } from '../guided/screenTypes';
import { FileProblem } from '../screens/FileProblem';

export const RECHECK_TEXT = 'Fixed the sheet? Drop the new file here to check again with the same rules.';

export interface RecheckRowProps {
  busy: boolean;
  problem: Problem | null;
  onOpen(files: File[]): void;
}

export function RecheckRow({ busy, problem, onOpen }: RecheckRowProps): React.JSX.Element {
  return (
    <div className="recheck-row">
      <p className="recheck-text">{RECHECK_TEXT}</p>
      {problem === null ? null : <FileProblem problem={problem} onChoose={() => undefined} embedded />}
      <DropZone onOpen={onOpen} disabled={busy} busyText={busy ? 'Reading your sheet' : null} variant="recheck" />
    </div>
  );
}
