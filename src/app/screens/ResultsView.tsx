// The Results_View, Step 3 (spec 3, Requirement 12; spec cold-read-design, Requirement 34). The verdict
// card of the Overview with the h1 "Findings" as its label, the View_Switch, the Result_Groups from
// `resultGroups` (Broken, Holds, Can't test, Needs a fix; empty groups left out) with the count pills on
// the row of the first group's label, the foot "Want to test something else too?" with the Heat_Button
// "Add a rule", the Recheck_Row and the "Sheet notes" disclosure that holds the Findings_Panel of
// spec 1 unchanged. It reads its props only and calls no worker.

import { useMemo } from 'react';
import type { Finding } from '../../model/findings';
import type { PartialLoadMessage } from '../../model/summary';
import type { WorkbookModel } from '../../model/workbook';
import { validateBinding } from '../../rules/binding/validate';
import { buildCellIndex } from '../../rules/cellIndex';
import { noNumberFormats } from '../../rules/number/source';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleId } from '../../rules/types';
import { resultGroups } from '../../rules/view/resultGroups';
import { buildRuleView, type RuleView } from '../../rules/view/ruleView';
import { detailView, type DetailView } from '../../rules/view/detailView';
import { verdictOf } from '../../rules/view/verdictSentence';
import { FindingsPanel } from '../FindingsPanel';
import { hintsForLogged } from '../fixHintsLogged';
import { PARAMETER_SLOTS } from '../guided/fixCheck';
import type { Problem, Verdict } from '../guided/screenTypes';
import { Disclosure } from '../parts/Disclosure';
import { FindingEvidence } from '../parts/FindingCard';
import { HeatButton } from '../parts/HeatButton';
import { MacrosWarning } from '../parts/MacrosWarning';
import { RecheckRow } from '../parts/RecheckRow';
import { RefText } from '../parts/RefText';
import { VerdictCard } from '../parts/VerdictCard';
import { VerdictChip } from '../parts/VerdictChip';
import { ViewSwitch, type View } from '../parts/ViewSwitch';
import { HONESTY_LINE } from './Overview';

// One class for each count pill, so the pill takes the colour of its status (review round 3, finding 7).
const PILL_CLASS: Record<Verdict, string> = {
  broken: 'count-pill-broken',
  holds: 'count-pill-holds',
  cant_test: 'count-pill-cant-test',
  needs_fix: 'count-pill-needs-fix',
  not_checked: 'count-pill-needs-fix',
};

export const FOOT_QUESTION = 'Want to test something else too?';

export interface ResultsViewProps {
  model: WorkbookModel;
  findings: readonly Finding[];
  partialLoad: PartialLoadMessage | null;
  entries: readonly RuleEntry[];
  macros: string | null;
  recheck: { busy: boolean; problem: Problem | null; onOpen(files: File[]): void };
  onSwitch(view: View): void;
  onDetail(id: RuleId): void;
  onFix(id: RuleId): void;
  /** The Heat_Button of the foot: opens the Say_Screen. */
  onAddRule(): void;
}

interface RowData {
  entry: RuleEntry;
  view: RuleView;
  /** The detail of a current Broken result, for the compare row and the sheet preview. */
  detail: DetailView | null;
  hints: { slotId: string; hint: string; fix: string }[];
}

function chipText(kind: Verdict, view: RuleView): string {
  return kind === 'needs_fix' ? 'Needs a fix' : view.statusLabel;
}

function BrokenRow({ row, onDetail }: { row: RowData; onDetail(id: RuleId): void }): React.JSX.Element {
  const { entry, view, detail } = row;
  return (
    <>
      {view.broken === null ? null : (
        <p className="overview-rule-cell">
          <span className="cell-label" data-workbook>
            {view.broken.cell}
          </span>
        </p>
      )}
      <button type="button" className="link-button" onClick={() => onDetail(entry.rule.id)}>
        <span aria-hidden="true">See why</span>
        <span className="vh">See the details</span>
      </button>
      {detail === null ? null : <FindingEvidence detail={detail} />}
    </>
  );
}

function CantTestRow({ view }: { view: RuleView }): React.JSX.Element {
  return (
    <>
      {view.summary === null ? null : <p className="results-cant-statement">{view.summary}</p>}
      {view.cantTest === null ? null : (
        <ul className="results-cant-cells">
          {view.cantTest.map((cell) => (
            <li key={cell.cell} data-workbook>
              <span className="cell-label">{cell.cell}</span>
              <ul>
                {cell.reasons.map((reason, i) => (
                  <li key={i}>{reason}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function NeedsFixRow({ row, onFix }: { row: RowData; onFix(id: RuleId): void }): React.JSX.Element {
  const { entry, view, hints } = row;
  return (
    <>
      {hints.length > 0 ? (
        <ul className="results-hints">
          {hints.map((h, i) => (
            <li key={i} data-workbook>{`${h.hint} ${h.fix}`}</li>
          ))}
        </ul>
      ) : view.notRun === null ? null : (
        <ul className="results-hints">
          {view.notRun.map((reason, i) => (
            <li key={i} data-workbook>
              {reason}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="link-button" onClick={() => onFix(entry.rule.id)}>
        Fix this rule
      </button>
    </>
  );
}

export function ResultsView({
  model,
  findings,
  partialLoad,
  entries,
  macros,
  recheck,
  onSwitch,
  onDetail,
  onFix,
  onAddRule,
}: ResultsViewProps): React.JSX.Element {
  const index = useMemo(() => buildCellIndex(model), [model]);
  const rows = useMemo(() => {
    const map = new Map<RuleId, RowData>();
    for (const entry of entries) {
      const resolved = validateBinding(entry.rule.spec, index);
      const binding = resolved.ok ? resolved.binding : undefined;
      const view = buildRuleView(entry.rule, entry.result, binding, findings, noNumberFormats);
      const issues = entry.result?.notRun?.issues;
      map.set(entry.rule.id, {
        entry,
        view,
        detail: detailView(entry.rule, entry.result, binding, noNumberFormats),
        hints: view.status === 'notRun' && issues !== undefined ? hintsForLogged(issues, PARAMETER_SLOTS) : [],
      });
    }
    return map;
  }, [entries, index, findings]);
  const verdict = useMemo(() => verdictOf(model, entries, index, noNumberFormats), [model, entries, index]);
  const groups = resultGroups(entries);
  const firstBroken = groups.find((g) => g.kind === 'broken')?.rules[0];
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  const pill = (kind: Verdict, word: string): { kind: Verdict; text: string } | null => {
    const n = groups.find((g) => g.kind === kind)?.count ?? 0;
    return n === 0 ? null : { kind, text: `${n} ${word}` };
  };
  const pills = [pill('broken', 'broken'), pill('holds', 'holds'), pill('cant_test', "can't test"), pill('needs_fix', 'needs a fix')].filter(
    (entry): entry is { kind: Verdict; text: string } => entry !== null,
  );
  const pillList =
    pills.length === 0 ? null : (
      <ul className="count-pills" aria-label="Counts">
        {pills.map(({ kind, text }) => (
          <li key={text} className={['count-pill', PILL_CLASS[kind]].join(' ')}>{text}</li>
        ))}
      </ul>
    );

  return (
    <div className="screen-results">
      <VerdictCard label="Findings" sentence={verdict.sentence} small={verdict.line ?? verdict.small}>
        {macros === null ? null : <MacrosWarning text={macros} />}
      </VerdictCard>
      <ViewSwitch current="findings" onChoose={onSwitch} count={total} />
      <div className="screen-card screen-card-body">
        {groups.map((group, g) => (
          <section key={group.kind} className="results-group" aria-label={group.name}>
            <div className="group-head">
              <h2>{`${group.name} (${group.count})`}</h2>
              {g === 0 ? pillList : null}
            </div>
            <ul className="overview-rules">
              {group.rules.map(({ ruleId }) => {
                const row = rows.get(ruleId);
                if (row === undefined) return null;
                return (
                  <li key={ruleId} className={`overview-rule overview-rule-${group.kind.replace('_', '-')}`}>
                    <p className="overview-rule-sentence" data-workbook>
                      <RefText text={row.view.sentence ?? `Rule ${ruleId}`} />
                    </p>
                    <VerdictChip verdict={group.kind} text={chipText(group.kind, row.view)} />
                    {group.kind === 'broken' ? <BrokenRow row={row} onDetail={onDetail} /> : null}
                    {group.kind === 'holds' && row.view.summary !== null ? (
                      <p className="results-holds">{row.view.summary}</p>
                    ) : null}
                    {group.kind === 'cant_test' ? <CantTestRow view={row.view} /> : null}
                    {group.kind === 'needs_fix' ? <NeedsFixRow row={row} onFix={onFix} /> : null}
                    {row.view.notes.map((note) => (
                      <p key={note} className="overview-rule-note" data-workbook>
                        {note}
                      </p>
                    ))}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {firstBroken === undefined ? null : <p className="actions-note">{HONESTY_LINE}</p>}
        <div className="foot actions-row">
          <span className="why">{FOOT_QUESTION}</span>
          <span className="btns">
            <HeatButton label="Add a rule" onClick={onAddRule} />
          </span>
        </div>
      </div>
      <RecheckRow busy={recheck.busy} problem={recheck.problem} onOpen={recheck.onOpen} />
      <Disclosure label="Sheet notes">
        <FindingsPanel findings={findings} partialLoad={partialLoad} />
      </Disclosure>
    </div>
  );
}
