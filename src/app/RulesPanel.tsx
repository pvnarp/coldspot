import { useMemo, useRef } from 'react';
import type { ReactElement } from 'react';
import type { WorkbookModel } from '../model/workbook';
import { validateBinding } from '../rules/binding/validate';
import { buildCellIndex } from '../rules/cellIndex';
import { noNumberFormats } from '../rules/number/source';
import { initialRulesState } from '../rules/state/rulesState';
import type { RulesState } from '../rules/state/rulesState';
import type { Rule } from '../rules/types';
import { buildRuleView } from '../rules/view/ruleView';
import { RuleEditor } from './RuleEditor';
import { RuleResultView } from './RuleResultView';
import type { RulesBinding } from './useRules';

// The Rules_Panel (task 23.4). It is separate from the FindingsPanel: it shows every Rule_Result and
// changes no Finding. Findings are passed to the view builder read only. A Check starts only from
// the "Check rules" button. While one runs there is no second start and no cancel. When every rule
// holds, each rule shows its own Holds text with its tried count and no other flag is raised.

export interface RulesPanelProps {
  rules: RulesBinding;
  /** The loaded Workbook_Model, or null when no workbook is loaded. */
  model: WorkbookModel | null;
}

const EMPTY_MODEL: WorkbookModel = {
  fileName: '',
  date1904: false,
  sheets: [],
  names: [],
  externalLinks: [],
};

function runningName(rule: Rule | undefined, sentence: string | null | undefined): string {
  if (rule === undefined) return 'a rule';
  return sentence ?? `Rule ${rule.id}`;
}

// The rules of the workbook the panel shows. Until the workbookChanged effect runs, the store can
// still hold the rules and results of the workbook before, so they are not shown beside the new
// model (PR #53 review round 1, blocking 2).
const NO_RULES: RulesState = initialRulesState;

export function RulesPanel({ rules, model }: RulesPanelProps): ReactElement {
  const { findings } = rules;
  // While the store catches up there is no empty message and no add, since an add would go to the
  // workbook before (PR #53 review round 2, should fix 2).
  const syncing = rules.rules.workbookKey !== model;
  const state = syncing ? NO_RULES : rules.rules;
  // A new-rule draft belongs to its workbook: another model starts an empty form, and a rejected
  // open, which keeps the model, keeps the draft (PR #53 review round 1, should fix 4).
  const generation = useRef<{ model: WorkbookModel | null; count: number }>({ model, count: 0 });
  if (generation.current.model !== model) generation.current = { model, count: generation.current.count + 1 };
  const index = useMemo(() => buildCellIndex(model ?? EMPTY_MODEL), [model]);
  const hasWorkbook = model !== null;
  const check = state.check;

  const views = state.rules.map((entry) => {
    const resolved = validateBinding(entry.rule.spec, index);
    const binding = resolved.ok ? resolved.binding : undefined;
    return { entry, view: buildRuleView(entry.rule, entry.result, binding, findings, noNumberFormats) };
  });

  const running = check === null ? null : views.find((v) => v.entry.rule.id === check.running);

  return (
    <section aria-label="Rules">
      <h2>Rules</h2>
      {!syncing && state.rules.length === 0 ? <p>There are no rules to check.</p> : null}
      {hasWorkbook && state.rules.length > 0 && check === null ? (
        <button type="button" onClick={rules.start}>
          Check rules
        </button>
      ) : null}
      {check === null ? null : (
        <p role="status">
          {`${check.finished} of ${check.ruleIds.length} rules`}
          {check.running === null
            ? ''
            : `. Checking: ${runningName(running?.entry.rule, running?.view.sentence)}`}
        </p>
      )}
      <ol>
        {views.map(({ entry, view }) => (
          <li key={entry.rule.id}>
            <RuleResultView view={view} />
            <RuleEditor
              hasWorkbook={hasWorkbook}
              rule={entry.rule}
              onAdd={rules.add}
              onChange={rules.change}
              onRemove={rules.remove}
            />
          </li>
        ))}
      </ol>
      <RuleEditor
        key={`new-${generation.current.count}`}
        hasWorkbook={hasWorkbook && !syncing}
        onAdd={rules.add}
        onChange={rules.change}
        onRemove={rules.remove}
      />
    </section>
  );
}
