import type { ReactElement } from 'react';
import type { RuleView } from '../rules/view/ruleView';

// The result view of one rule (task 23.3). It renders the plain structure that `buildRuleView`
// returns and adds no wording of its own, so nothing here can read as a pass. The Not_Narrowed_Note
// sits in the same block as the Breaking_Input, and each Lookup_Warning note sits beside the status.

// Values and input lines keep their spaces, so a break between "A B" and "A  B" can be seen
// (PR #53 review round 1, should fix 5).
const KEEP_SPACES = { whiteSpace: 'pre-wrap' } as const;

export function RuleResultView({ view }: { view: RuleView }): ReactElement {
  const { broken } = view;
  return (
    <div className="rule-result" data-status={view.status ?? 'none'}>
      {view.sentence === null ? null : <p className="rule-sentence">{view.sentence}</p>}
      <div className="rule-status-line">
        <strong className="rule-status">{view.statusLabel}</strong>
        {view.notes.map((note, index) => (
          <span key={index} className="rule-note">
            {note}
          </span>
        ))}
      </div>
      {view.summary === null ? null : <p className="rule-summary">{view.summary}</p>}
      {broken === null ? null : (
        <div className="rule-broken">
          <p className="rule-broken-cell">{broken.cell}</p>
          <div className="rule-breaking-input">
            <ul>
              {broken.inputs.map((line, index) => (
                <li key={index} style={KEEP_SPACES}>
                  {line}
                </li>
              ))}
            </ul>
            {broken.narrowingNote === null ? null : (
              <p className="rule-narrowing-note">{broken.narrowingNote}</p>
            )}
          </div>
          <p className="rule-expected" style={KEEP_SPACES}>
            {broken.expected}
          </p>
          <p className="rule-actual" style={KEEP_SPACES}>
            {broken.actual}
          </p>
          <p className="rule-not-proof">{broken.notAProof}</p>
        </div>
      )}
      {view.cantTest === null ? null : (
        <ul className="rule-cant-test">
          {view.cantTest.map((entry, index) => (
            <li key={index}>
              <span className="rule-cant-test-cell">{entry.cell}</span>
              <ul>
                {entry.reasons.map((reason, at) => (
                  <li key={at}>{reason}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {view.notRun === null ? null : (
        <ul className="rule-not-run">
          {view.notRun.map((reason, index) => (
            <li key={index}>{reason}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
