// The File_Problem (spec 3, Requirement 4, criterion 6; spec cold-read-design, Requirement 33, C1):
// the Mock's `.problem` panel. An icon tile (drawn by CSS), the first sentence of the problem as a
// bold title, the rest of the problem (where the exact sizes and types are) in the `.said` box, the
// Suggested_Fix as the `.todo` line, and one Heat_Button that opens the file picker owned by the
// parent. The text of `.file-problem-text` stays the problem, a space and the fix, in that order;
// CSS puts the `.said` box under the fix, as the Mock does. `embedded` drops the button (the
// Recheck_Row has its own).

import type { Problem } from '../guided/screenTypes';
import { HeatButton } from '../parts/HeatButton';

export interface FileProblemProps {
  problem: Problem;
  onChoose(): void;
  embedded?: boolean;
}

/** The first sentence of a message and the rest. A message with one sentence has no rest. */
export function splitTitle(text: string): { title: string; rest: string } {
  const at = text.search(/[.!?](\s|$)/);
  if (at < 0 || at + 1 >= text.length) return { title: text, rest: '' };
  return { title: text.slice(0, at + 1), rest: text.slice(at + 1).trim() };
}

export function FileProblem({ problem, onChoose, embedded = false }: FileProblemProps): React.JSX.Element {
  const { title, rest } = splitTitle(problem.text);
  // Round 4, 24.5: a "too large" problem shows the short heading (drawn by CSS, so the problem text
  // stays exactly the spec 1 sentence) and the sizes as a small mono line.
  const sizes = /^This file is \d+\.\d+ MiB \(/.test(title);
  return (
    <div className="file-problem problem" role="alert">
      <span className="pi" aria-hidden="true" />
      <div className="pt">
        <p className="file-problem-text">
          <strong className={sizes ? 'ptitle ptitle-sizes' : 'ptitle'}>{title}</strong>
          {rest === '' ? null : (
            <>
              {' '}
              <span className="said">{rest}</span>
            </>
          )}{' '}
          <span className="todo">{problem.fix}</span>
        </p>
        {embedded ? null : (
          <div className="foot problem-foot">
            <span className="btns">
              <HeatButton label="Choose another file" onClick={onChoose} />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
