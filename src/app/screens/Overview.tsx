// The Overview, Step 3 (spec 3, Requirement 9 criteria 9 to 11, Requirement 10 and design, "Step 3";
// spec cold-read-design, Requirements 32 and 34). Parts in order (the Top_Band and the Footer_Credit
// belong to the page): the verdict card (the ghost tile, one sentence from the findings as the h1, a
// small line, the Macros_Warning and the file line), the View_Switch, the Workbook overview card
// (`OverviewCard`: sheet pills, the map with its legend, the cover rows and the coverage line) and the
// Recheck_Row. It holds no hook that reads the workbook; it works from the props. When every Rule
// holds, the All_Clear_State takes the place of the verdict, and the "What next" card follows the
// overview card.

import { useMemo } from 'react';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { validateBinding } from '../../rules/binding/validate';
import { buildCellIndex } from '../../rules/cellIndex';
import { noNumberFormats } from '../../rules/number/source';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleId } from '../../rules/types';
import { coverRule, type CoverStatus } from '../../rules/view/coverRules';
import type { MapView } from '../../rules/view/mapTiles';
import { resultGroups } from '../../rules/view/resultGroups';
import { buildRuleView, type RuleView } from '../../rules/view/ruleView';
import type { TestableCount } from '../../rules/view/testableCount';
import { verdictOf } from '../../rules/view/verdictSentence';
import type { Problem } from '../guided/screenTypes';
import { FileLine } from '../parts/FileLine';
import { HeatButton } from '../parts/HeatButton';
import { MacrosWarning } from '../parts/MacrosWarning';
import { RecheckRow } from '../parts/RecheckRow';
import { VerdictCard } from '../parts/VerdictCard';
import { ViewSwitch, type View } from '../parts/ViewSwitch';
import { AllClear, allClearProps } from './AllClear';
import { OverviewCard } from './OverviewCard';
import { WhatNext } from './WhatNext';

export interface OverviewProps {
  model: WorkbookModel;
  findings: readonly Finding[];
  entries: readonly RuleEntry[];
  counts: TestableCount;
  map: MapView;
  macros: string | null;
  /** The Recheck_Row under the card (Requirement 34, criterion 2). */
  recheck: { busy: boolean; problem: Problem | null; onOpen(files: File[]): void };
  onSwitch(view: View): void;
  onDetail(id: RuleId): void;
  onFix(id: RuleId): void;
  onSeeFindings(): void;
  /** The Heat_Button of the "What next" card of the All_Clear_State: opens the Say_Screen. */
  onAddRule(): void;
  /** The text button of the "What next" card: goes to Step 1. */
  onTryAnother(): void;
}

export const HONESTY_LINE = 'Holds means Coldspot found no break in the scenarios it tried. It is not a proof.';

function coverStatus(view: RuleView): CoverStatus {
  switch (view.status) {
    case 'broken':
      return 'broken';
    case 'holds':
      return 'holds';
    case 'cantTest':
      return 'cant';
    case 'notRun':
      return 'fix';
    case null:
      return 'none';
  }
}

export function Overview({
  model,
  findings,
  entries,
  counts,
  map,
  macros,
  recheck,
  onSwitch,
  onDetail,
  onFix,
  onSeeFindings,
  onAddRule,
  onTryAnother,
}: OverviewProps): React.JSX.Element {
  const index = useMemo(() => buildCellIndex(model), [model]);
  const rules = useMemo(
    () =>
      entries.map((entry, i) => {
        const resolved = validateBinding(entry.rule.spec, index);
        const binding = resolved.ok ? resolved.binding : undefined;
        const view = buildRuleView(entry.rule, entry.result, binding, findings, noNumberFormats);
        return coverRule(entry.rule.id, i + 1, coverStatus(view), binding, view.notes);
      }),
    [entries, index, findings],
  );
  const verdict = useMemo(() => verdictOf(model, entries, index, noNumberFormats), [model, entries, index]);
  const groups = resultGroups(entries);
  const firstBroken = rules.find((r) => r.status === 'broken');
  const clear = allClearProps(entries, counts);

  return (
    <div className="screen-overview">
      {clear === null ? (
        <VerdictCard sentence={verdict.sentence} small={verdict.line ?? verdict.small}>
          {macros === null ? null : <MacrosWarning text={macros} />}
        </VerdictCard>
      ) : (
        <div className="screen-card screen-card-lead">
          {macros === null ? null : <MacrosWarning text={macros} />}
          <AllClear {...clear} />
          <FileLine withChange />
        </div>
      )}
      <ViewSwitch current="overview" onChoose={onSwitch} count={groups.reduce((sum, g) => sum + g.count, 0)} />
      <OverviewCard map={map} counts={counts} rules={rules} allClear={clear !== null} onOpen={onDetail} onFix={onFix}>
        {firstBroken === undefined && clear === null ? <HeatButton label="Open the findings" onClick={onSeeFindings} /> : null}
      </OverviewCard>
      {clear === null ? null : <WhatNext onAddRule={onAddRule} onTryAnother={onTryAnother} />}
      <RecheckRow busy={recheck.busy} problem={recheck.problem} onOpen={recheck.onOpen} />
    </div>
  );
}
