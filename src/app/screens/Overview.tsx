// The Overview, Step 3 (spec 3, Requirement 9 criteria 9 to 11, Requirement 10 and design, "Step 3").
// Parts in the order of Requirement 10, criterion 1 (the Top_Band and the Footer_Credit belong to
// the page): the Macros_Warning, the summary line, the View_Switch, the Testable_Count lines, the
// Workbook_Map with the Map_Key, the list of Rules, the honesty line and the Heat_Button. It holds
// no hook that reads the workbook; it works from the props. When every Rule holds, the All_Clear_State
// (task 17.1, All_Clear part) takes the place of the heading and the summary line and holds the one
// Heat_Button.

import { useMemo } from 'react';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { validateBinding } from '../../rules/binding/validate';
import { buildCellIndex } from '../../rules/cellIndex';
import { groupThousands } from '../../rules/number/plain';
import { noNumberFormats } from '../../rules/number/source';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleId } from '../../rules/types';
import type { MapView } from '../../rules/view/mapTiles';
import { resultGroups } from '../../rules/view/resultGroups';
import { buildRuleView, type RuleView } from '../../rules/view/ruleView';
import type { Pair, TestableCount } from '../../rules/view/testableCount';
import { whyLine } from '../../rules/view/whyLine';
import type { Verdict } from '../guided/screenTypes';
import { FileLine } from '../parts/FileLine';
import { GhostMarker } from '../parts/GhostMarker';
import { HeatButton } from '../parts/HeatButton';
import { MacrosWarning } from '../parts/MacrosWarning';
import { MapKey } from '../parts/MapKey';
import { VerdictChip } from '../parts/VerdictChip';
import { ViewSwitch, type View } from '../parts/ViewSwitch';
import { AllClear, allClearProps } from './AllClear';
import { WorkbookMap } from './WorkbookMap';

export interface OverviewProps {
  model: WorkbookModel;
  findings: readonly Finding[];
  entries: readonly RuleEntry[];
  counts: TestableCount;
  map: MapView;
  macros: string | null;
  onSwitch(view: View): void;
  onDetail(id: RuleId): void;
  onFix(id: RuleId): void;
  onSeeFindings(): void;
  /** The Heat_Button of the All_Clear_State: opens the Say_Screen. */
  onAddRule(): void;
}

export const HONESTY_LINE = 'Holds means Coldspot found no break in the scenarios it tried. It is not a proof.';
export const COUNT_NOTE = 'A rule checks the cells it depends on, not every cell that can be tested.';

function countLine(pair: Pair): string {
  const word = pair.n === 1 ? 'formula cell' : 'formula cells';
  return `${groupThousands(String(pair.t))} of ${groupThousands(String(pair.n))} ${word} can be tested`;
}

function otherLine(pair: Pair): string {
  const other = pair.n - pair.t;
  const word = other === 1 ? 'formula cell carries' : 'formula cells carry';
  return `The other ${groupThousands(String(other))} ${word} a Cannot test mark, so no rule can check them.`;
}

function verdictOf(view: RuleView): Verdict {
  switch (view.status) {
    case 'broken':
      return 'broken';
    case 'holds':
      return 'holds';
    case 'cantTest':
      return 'cant_test';
    case 'notRun':
      return 'needs_fix';
    case null:
      return 'not_checked';
  }
}

function chipText(view: RuleView, scenarios: number): string {
  if (view.status === 'holds') return `Holds, ${groupThousands(String(scenarios))} ${scenarios === 1 ? 'scenario' : 'scenarios'} tried`;
  if (view.status === 'notRun') return 'Needs a fix';
  return view.statusLabel;
}

interface RowProps {
  entry: RuleEntry;
  view: RuleView;
  why: string | null;
  onDetail(id: RuleId): void;
  onFix(id: RuleId): void;
}

function RuleRow({ entry, view, why, onDetail, onFix }: RowProps): React.JSX.Element {
  const id = entry.rule.id;
  const verdict = verdictOf(view);
  const scenarios = entry.result === null ? 0 : entry.result.scenariosTried;
  return (
    <li className={`overview-rule overview-rule-${verdict.replace('_', '-')}`}>
      <p className="overview-rule-sentence" data-workbook>
        {view.sentence ?? `Rule ${id}`}
      </p>
      <VerdictChip verdict={verdict} text={chipText(view, scenarios)} />
      {verdict === 'broken' && view.broken !== null ? (
        <>
          {why === null ? null : (
            <p className="overview-rule-why" data-workbook>
              {why}
            </p>
          )}
          <p className="overview-rule-cell">
            <GhostMarker name="Broken cell" size="inline" />
            <span className="cell-label" data-workbook>
              {view.broken.cell}
            </span>
          </p>
          <button type="button" className="link-button" onClick={() => onDetail(id)}>
            See the details
          </button>
        </>
      ) : null}
      {view.notes.map((note) => (
        <p key={note} className="overview-rule-note" data-workbook>
          {note}
        </p>
      ))}
      {view.cantTest === null
        ? null
        : view.cantTest.map((cell) => (
            <p key={cell.cell} className="overview-rule-cant" data-workbook>{`Not checked: ${cell.cell} cannot be tested.`}</p>
          ))}
      {verdict === 'needs_fix' ? (
        <button type="button" className="link-button" onClick={() => onFix(id)}>
          Fix this rule
        </button>
      ) : null}
    </li>
  );
}

export function Overview({
  model,
  findings,
  entries,
  counts,
  map,
  macros,
  onSwitch,
  onDetail,
  onFix,
  onSeeFindings,
  onAddRule,
}: OverviewProps): React.JSX.Element {
  const index = useMemo(() => buildCellIndex(model), [model]);
  const rows = useMemo(
    () =>
      entries.map((entry) => {
        const resolved = validateBinding(entry.rule.spec, index);
        const binding = resolved.ok ? resolved.binding : undefined;
        const view = buildRuleView(entry.rule, entry.result, binding, findings, noNumberFormats);
        return { entry, view, why: whyLine(entry.rule, entry.result, binding, noNumberFormats) };
      }),
    [entries, index, findings],
  );
  const groups = resultGroups(entries);
  const count = (kind: Verdict): number => groups.find((g) => g.kind === kind)?.count ?? 0;
  const firstBroken = rows.find((r) => r.view.status === 'broken');
  const clear = allClearProps(entries, counts);

  return (
    <div className="screen-overview">
      <div className="screen-card screen-card-lead">
        {clear === null ? <h1>Overview</h1> : null}
        {macros === null ? null : <MacrosWarning text={macros} />}
        {clear === null ? (
          <>
            <p className="overview-summary">{`Broken: ${count('broken')}. Holds: ${count('holds')}. Can't test: ${count('cant_test')}. Needs a fix: ${count('needs_fix')}.`}</p>
            <FileLine withChange />
          </>
        ) : (
          <>
            <AllClear {...clear} onAddRule={onAddRule} />
            <FileLine withChange />
          </>
        )}
      </div>
      <ViewSwitch current="overview" onChoose={onSwitch} count={groups.reduce((sum, g) => sum + g.count, 0)} />
      <div className="screen-card screen-card-body">
        <h2 className="overview-card-title">Workbook overview</h2>
        <div className="overview-grid">
          <div className="overview-map-col">
            <div className="overview-counts">
              <p className="overview-count-total">{countLine(counts.total)}</p>
              {counts.sheets.map((sheet, i) => (
                <p key={`${i}:${sheet.name}`} className="overview-count-sheet" data-workbook>{`${sheet.name}: ${countLine(sheet.pair)}`}</p>
              ))}
              {counts.total.t < counts.total.n ? <p className="overview-count-other">{otherLine(counts.total)}</p> : null}
              <p className="overview-count-note">{COUNT_NOTE}</p>
            </div>
            <WorkbookMap map={map} onOpen={onDetail} />
            <MapKey />
          </div>
          <div className="overview-rules-col">
            <h2>Rules</h2>
            <ul className="overview-rules">
              {rows.map((row) => (
                <RuleRow key={row.entry.rule.id} {...row} onDetail={onDetail} onFix={onFix} />
              ))}
            </ul>
            <p className="overview-honesty">{HONESTY_LINE}</p>
            {firstBroken !== undefined ? (
              <HeatButton label="See why it breaks" onClick={() => onDetail(firstBroken.entry.rule.id)} />
            ) : clear === null ? (
              <HeatButton label="Open the findings" onClick={onSeeFindings} />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
