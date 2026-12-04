// The Say_Screen, Step 2 (spec 3, design "Step 2", Requirement 6). It lists the Rules, shows the
// five Rule_Templates (three, then two more under "More kinds of rule"), a picker that chooses which
// card is shown, and the Heat_Button "Check rules". It adds no Rule on its own: "Add rule" checks the
// binding with spec 2's `validateBinding` first, then calls `onAdd` or `onChange`, or sends the typed
// text to `onFix`. Rules live in the caller's store, in memory for the visit only (Requirement 6,
// criterion 12): this file touches no storage.
// Differences from the design's props: `findings` (for `buildRuleView`), `draft` (the text to show
// again on a return from the Fix_Screen), `justAdded` (the Toast after a pass on the Fix_Screen), and
// the Toast is held here, not by the caller.

import { useMemo, useState } from 'react';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { validateBinding } from '../../rules/binding/validate';
import type { BindingIssue } from '../../rules/binding/validate';
import { buildCellIndex } from '../../rules/cellIndex';
import { noNumberFormats } from '../../rules/number/source';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleId, RuleSpec } from '../../rules/types';
import { buildRuleView } from '../../rules/view/ruleView';
import type { FixDraft } from '../guided/navState';
import type { Verdict } from '../guided/screenTypes';
import { TEMPLATES, isTemplateId, keepListEntries, slotsFromSpec } from '../guided/templates';
import type { TemplateId } from '../guided/templates';
import { Disclosure } from '../parts/Disclosure';
import { FileLine } from '../parts/FileLine';
import { HeatButton } from '../parts/HeatButton';
import { MacrosWarning } from '../parts/MacrosWarning';
import { TemplatePicker } from '../parts/TemplatePicker';
import { VerdictChip } from '../parts/VerdictChip';
import { RuleTemplate } from './RuleTemplate';
import { TOAST_TEXT, Toast } from './Toast';
import type { ToastState } from './Toast';

export interface SayScreenProps {
  model: WorkbookModel;
  entries: readonly RuleEntry[];
  findings: readonly Finding[];
  checking: boolean;
  macros: string | null;
  /** The failed template, when the page returns from the Fix_Screen. */
  draft: FixDraft | null;
  /** True on the return from a pass on the Fix_Screen: the Toast "Rule added" shows at once (Requirement 6, criterion 9). */
  justAdded?: boolean;
  onAdd(spec: RuleSpec): void;
  onChange(id: RuleId, spec: RuleSpec): void;
  onRemove(id: RuleId): void;
  onCheck(): void;
  onFix(draft: FixDraft, issues: BindingIssue[]): void;
}

const FIRST: TemplateId = 'offsetting_pair';
const EXTRA: TemplateId[] = ['totals', 'resort'];
const VERDICT = { holds: 'holds', broken: 'broken', cantTest: 'cant_test', notRun: 'needs_fix' } as const;

interface Seed {
  /** Changes to restart the card with `slots`. */
  key: number;
  slots?: Record<string, string>;
}

function startShown(draft: FixDraft | null): TemplateId {
  return draft !== null && isTemplateId(draft.templateId) ? draft.templateId : FIRST;
}

export function SayScreen({
  model,
  entries,
  findings,
  checking,
  macros,
  draft,
  justAdded = false,
  onAdd,
  onChange,
  onRemove,
  onCheck,
  onFix,
}: SayScreenProps): React.JSX.Element {
  const index = useMemo(() => buildCellIndex(model), [model]);
  const sheets = useMemo(() => model.sheets.map((s) => s.name), [model]);
  const [shown, setShown] = useState<TemplateId>(() => startShown(draft));
  const [moreOpen, setMoreOpen] = useState<boolean>(() => EXTRA.includes(startShown(draft)));
  const [editing, setEditing] = useState<{ id: RuleId; templateId: TemplateId } | null>(() =>
    draft !== null && draft.editing !== null && isTemplateId(draft.templateId)
      ? { id: draft.editing, templateId: draft.templateId }
      : null,
  );
  const [seeds, setSeeds] = useState<Partial<Record<TemplateId, Seed>>>(() =>
    draft !== null && isTemplateId(draft.templateId) ? { [draft.templateId]: { key: 0, slots: draft.slots } } : {},
  );
  const [toast, setToast] = useState<ToastState | null>(() => (justAdded ? { text: TOAST_TEXT.ruleAdded, id: 1 } : null));

  const restart = (id: TemplateId, slots?: Record<string, string>): void =>
    setSeeds((now) => ({ ...now, [id]: { key: (now[id]?.key ?? 0) + 1, ...(slots === undefined ? {} : { slots }) } }));

  const submit = (templateId: TemplateId, built: RuleSpec, slots: Record<string, string>): void => {
    const editingHere = editing !== null && editing.templateId === templateId ? editing.id : null;
    // The card shows the first entry of each list only; the rest of the rule's binding is kept. The
    // kept entries are merged before the check, so the binding check sees the whole rule.
    const original = editingHere === null ? undefined : entries.find((e) => e.rule.id === editingHere);
    const spec = original === undefined ? built : keepListEntries(original.rule.spec, built);
    const result = validateBinding(spec, index);
    if (!result.ok) {
      onFix({ templateId, slots, editing: editingHere }, result.issues);
      return;
    }
    if (editingHere !== null) {
      onChange(editingHere, spec);
      setEditing(null);
    } else {
      onAdd(spec);
    }
    restart(templateId);
    setToast({ text: TOAST_TEXT.ruleAdded, id: (toast?.id ?? 0) + 1 });
  };

  const change = (entry: RuleEntry): void => {
    const { templateId, slots } = slotsFromSpec(entry.rule.spec);
    setEditing({ id: entry.rule.id, templateId });
    restart(templateId, slots);
    if (EXTRA.includes(templateId)) setMoreOpen(true);
    setShown(templateId);
  };

  // Removing the rule being edited ends the edit: the card then adds a new rule.
  const remove = (id: RuleId): void => {
    if (editing !== null && editing.id === id) setEditing(null);
    onRemove(id);
  };

  const toggleMore = (open: boolean): void => {
    setMoreOpen(open);
    // The shown card must stay a listed choice (design, "Phone layouts", item 3).
    if (!open && EXTRA.includes(shown)) setShown(FIRST);
  };

  const card = (id: TemplateId): React.JSX.Element => {
    const template = TEMPLATES.find((t) => t.id === id);
    if (template === undefined) throw new Error(`no template ${id}`);
    const seed = seeds[id];
    return (
      <RuleTemplate
        key={`${id}-${seed?.key ?? 0}`}
        template={template}
        sheets={sheets}
        index={index}
        shown={shown === id}
        {...(seed?.slots === undefined ? {} : { initialSlots: seed.slots })}
        onSubmit={(spec, slots) => submit(id, spec, slots)}
      />
    );
  };

  const options = TEMPLATES.filter((t) => moreOpen || !EXTRA.includes(t.id)).map((t) => ({ id: t.id, label: t.label }));

  return (
    <div className="screen-say">
      <h1>Say what should hold</h1>
      <FileLine />
      {macros === null ? null : <MacrosWarning text={macros} />}
      <ol className="say-rules">
        {entries.map((entry) => {
          const resolved = validateBinding(entry.rule.spec, index);
          const view = buildRuleView(entry.rule, entry.result, resolved.ok ? resolved.binding : undefined, findings, noNumberFormats);
          const verdict: Verdict = view.status === null ? 'not_checked' : VERDICT[view.status];
          return (
            <li key={entry.rule.id} className="say-rule">
              <span className="say-rule-sentence" data-workbook>{view.sentence ?? `Rule ${entry.rule.id}`}</span>{' '}
              <VerdictChip verdict={verdict} text={view.statusLabel} />
              <button type="button" onClick={() => change(entry)}>
                Change
              </button>
              <button type="button" onClick={() => remove(entry.rule.id)}>
                Remove
              </button>
            </li>
          );
        })}
      </ol>
      <TemplatePicker options={options} shown={shown} onShow={setShown} />
      {TEMPLATES.filter((t) => !EXTRA.includes(t.id)).map((t) => card(t.id))}
      <Disclosure label="More kinds of rule" open={moreOpen} onToggle={toggleMore}>
        {EXTRA.map(card)}
      </Disclosure>
      {entries.length > 0 && !checking ? (
        <div className="actions-row actions-row-end">
          <HeatButton label="Check rules" onClick={onCheck} />
        </div>
      ) : null}
      {/* Mounted only while a toast shows, so the page has no empty extra status node. */}
      {toast === null ? null : <Toast message={toast.text} id={toast.id} onDismiss={() => setToast(null)} />}
    </div>
  );
}
