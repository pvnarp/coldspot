// One Rule_Template card (spec 3, design "Step 2", Requirement 6, criteria 4 to 8 and 14; spec
// cold-read-design, Requirement 33, D2 to D4). The slot text lives in this component's own state, so
// it is kept while the card is hidden (`data-shown` "false") and the card stays mounted. Slots render
// in sentence order as inline chips (`.slotw`), so the focus order follows the sentence. The live
// sentence is spec 2's `ruleSentence` for a draft that binds. The Probe_Ranges sit in the "How far
// to test" disclosure, which opens by itself when a range is at fault. The foot row holds "Add rule"
// on the left and the caller's `footer` (the heat button) on the right.
// Props beyond the design's `{ template, sheets, initial, onSubmit }`: `index` (to bind the draft),
// `shown`, and `initialSlots` (slot text to start from, for Change and a return from the Fix_Screen).
// Task 10.3: `fix` is the Fix_Screen's form mode (aria-invalid and hints on the card).

import { useState } from 'react';
import type { ReactNode } from 'react';
import { validateBinding } from '../../rules/binding/validate';
import type { CellIndex } from '../../rules/cellIndex';
import { noNumberFormats } from '../../rules/number/source';
import { ruleSentence } from '../../rules/sentence/ruleSentence';
import type { RuleSpec } from '../../rules/types';
import { buildSpec, slotsOf } from '../guided/templates';
import type { ProbeDef, TemplateDef } from '../guided/templates';
import { CellSlot } from '../parts/CellSlot';
import { RangeFields } from '../parts/RangeFields';
import type { RangeField } from '../parts/RangeFields';

/**
 * The Fix_Screen's use of the card (Requirement 7, criteria 9 and 10). `describedBy` maps a slot id
 * (`{id}.range` for the from, to and step fields) to the ids of its Fix_Hints; a slot in it is at
 * fault. `onEdit` gets the slot text after each change. In this mode the card shows no live
 * sentence and no "Add rule" button, and it checks nothing: the caller does.
 */
export interface FixMode {
  describedBy: Readonly<Record<string, string>>;
  /**
   * For a `{id}.range` slot in `describedBy`, the fields of the line that are at fault. Only those
   * get `aria-invalid` (Requirement 7, criterion 9). A slot with no entry here has all three marked.
   */
  fields?: Readonly<Record<string, readonly RangeField[]>>;
  onEdit(slots: Record<string, string>): void;
  /** The `.hint.warn` lines under the sentence (spec cold-read-design, E1). */
  hints?: ReactNode;
  /** For a `{id}.range` slot, the `.err` line under its fields. Its id is the one in `describedBy`. */
  rangeErrors?: Readonly<Record<string, ReactNode>>;
  /** The left text of the foot row, for example "Fix the 2 marked parts to check this rule.". */
  why?: ReactNode;
}

export interface RuleTemplateProps {
  template: TemplateDef;
  sheets: string[];
  /** Needed for the live sentence. A card in fix mode shows none, so it may leave this out. */
  index?: CellIndex;
  shown: boolean;
  initialSlots?: Record<string, string>;
  fix?: FixMode;
  /** Called with the built spec and the slot text as typed (sheets filled in). */
  onSubmit(spec: RuleSpec, slots: Record<string, string>): void;
  /** The heat button on the right of the foot row. */
  footer?: ReactNode;
  /** The text of the left button of the foot row. Default "Add rule" (round 4, 24.0d). */
  addLabel?: string;
}

function rangeLabel(probe: ProbeDef, cellText: string): string {
  if (probe.id === 'base') return 'Base amounts';
  if (probe.cellSlot === null) return 'Refund amounts';
  return cellText === '' ? 'Values to try' : `Values for ${cellText}`;
}

export function RuleTemplate({
  template,
  sheets,
  index,
  shown,
  initialSlots,
  fix,
  onSubmit,
  footer,
  addLabel = 'Add rule',
}: RuleTemplateProps): React.JSX.Element {
  const [typed, setTyped] = useState<Record<string, string>>(initialSlots ?? {});
  // The app has no default range (spec 2 criterion 1.8). Round 4 (24.0d): "How far to test" starts
  // closed, with a short note beside the summary while a range is empty, and opens by itself when a
  // range is at fault or "Add rule" is pressed with a range empty.
  const [advOpen, setAdvOpen] = useState(false);
  const rangesEmpty = template.probes.some((p) =>
    ['min', 'max', 'step'].some((k) => (typed[`${p.id}.${k}`] ?? '').trim() === ''),
  );
  const slots = slotsOf(template);
  const sheetIn = (from: Record<string, string>, id: string): string => from[`${id}.sheet`] ?? sheets[0] ?? '';
  const sheetOf = (id: string): string => sheetIn(typed, id);

  // The text of every slot, with the sheet filled in for the cell and range slots.
  const fullOf = (from: Record<string, string>): Record<string, string> => {
    const out: Record<string, string> = { ...from };
    for (const slot of slots) if (slot.kind !== 'number') out[`${slot.id}.sheet`] = sheetIn(from, slot.id);
    return out;
  };
  const full = (): Record<string, string> => fullOf(typed);
  const set = (key: string, value: string): void => {
    const next = { ...typed, [key]: value };
    setTyped(next);
    if (fix !== undefined) fix.onEdit(fullOf(next));
  };
  // The state of a slot at fault, from the Fix_Screen: it is in `describedBy`, with its hint ids.
  const fault = (slotId: string): { invalid: boolean; hintId?: string } => {
    const ids = fix?.describedBy[slotId];
    return ids === undefined ? { invalid: false } : { invalid: true, hintId: ids };
  };

  const filled =
    slots.every((s) => (typed[s.id] ?? '').trim() !== '') &&
    template.probes.every((p) => ['min', 'max', 'step'].every((k) => (typed[`${p.id}.${k}`] ?? '').trim() !== ''));
  let sentence: string | null = null;
  if (filled && fix === undefined && index !== undefined) {
    const result = validateBinding(buildSpec(template.id, full()), index);
    if (result.ok) sentence = ruleSentence(result.binding, noNumberFormats);
  }
  const rangeAtFault = template.probes.some((p) => fault(`${p.id}.range`).invalid);

  return (
    <section className="template-card sentence-card" role="group" aria-label={template.label} data-shown={shown ? 'true' : 'false'}>
      <h3 className="template-heading">{template.label}</h3>
      <span className="cap">{fix === undefined ? '2. Point it at cells' : 'Point it at cells'}</span>
      <p className="template-sentence-parts sentence">
        {template.parts.map((part, i) =>
          'text' in part ? (
            <span key={i}>{part.text}</span>
          ) : (
            <span key={i}>
              {part.slot.kind === 'number' ? (
                <span className={`slotw num${fault(part.slot.id).invalid ? ' bad' : ''}`}>
                  <input
                    type="text"
                    aria-label={part.slot.role}
                    placeholder={part.slot.placeholder}
                    value={typed[part.slot.id] ?? ''}
                    {...(fault(part.slot.id).invalid ? { 'aria-invalid': true } : {})}
                    {...(fault(part.slot.id).hintId === undefined ? {} : { 'aria-describedby': fault(part.slot.id).hintId })}
                    onChange={(e) => set(part.slot.id, e.target.value)}
                  />
                </span>
              ) : (
                <CellSlot
                  {...fault(part.slot.id)}
                  role={part.slot.role}
                  placeholder={part.slot.placeholder}
                  sheets={sheets}
                  sheet={sheetOf(part.slot.id)}
                  value={typed[part.slot.id] ?? ''}
                  onChange={(v) => set(part.slot.id, v)}
                  onSheetChange={(s) => set(`${part.slot.id}.sheet`, s)}
                />
              )}
            </span>
          ),
        )}
      </p>
      {fix === undefined || fix.hints === undefined ? null : fix.hints}
      {template.probes.length === 0 ? null : (
        <details
          className="adv"
          open={advOpen || rangeAtFault}
          onToggle={(e) => setAdvOpen(e.currentTarget.open)}
        >
          <summary>
            How far to test
            {rangesEmpty ? <span className="adv-note">needs ranges</span> : null}
          </summary>
          <div className="stack-lg">
            <p className="def">
              Coldspot tries values from the smallest to the largest, one step apart. Each range needs all three.
            </p>
            {template.probes.map((probe) => {
              const cellText = probe.cellSlot === null ? '' : (typed[probe.cellSlot] ?? '').trim();
              const lead =
                probe.cellSlot === null ? 'Try refund amounts' : `Try values for ${cellText === '' ? 'the cell' : cellText}`;
              const rangeKey = `${probe.id}.range`;
              const error = fix?.rangeErrors?.[rangeKey];
              return (
                <RangeFields
                  key={probe.id}
                  lead={lead}
                  label={rangeLabel(probe, cellText)}
                  from={typed[`${probe.id}.min`] ?? ''}
                  to={typed[`${probe.id}.max`] ?? ''}
                  step={typed[`${probe.id}.step`] ?? ''}
                  {...(fault(rangeKey).invalid
                    ? { invalid: [...(fix?.fields?.[rangeKey] ?? (['from', 'to', 'step'] as RangeField[]))] }
                    : {})}
                  {...(fault(rangeKey).hintId === undefined ? {} : { hintId: fault(rangeKey).hintId })}
                  {...(error === undefined ? {} : { error })}
                  onChange={(patch) => {
                    if (patch.from !== undefined) set(`${probe.id}.min`, patch.from);
                    if (patch.to !== undefined) set(`${probe.id}.max`, patch.to);
                    if (patch.step !== undefined) set(`${probe.id}.step`, patch.step);
                  }}
                />
              );
            })}
          </div>
        </details>
      )}
      {sentence === null ? null : <p className="template-sentence">{sentence}</p>}
      <div className="foot">
        {fix === undefined ? (
          <button
            type="button"
            className="add-rule btn text"
            onClick={() => {
              // Round 4, 24.0d: with a range still empty, "How far to test" opens so nothing required stays hidden.
              if (rangesEmpty) setAdvOpen(true);
              onSubmit(buildSpec(template.id, full()), full());
            }}
          >
            {addLabel === 'Add rule' ? (
              'Add rule'
            ) : (
              <>
                <span aria-hidden="true">{addLabel}</span>
                <span className="vh">Add rule</span>
              </>
            )}
          </button>
        ) : (
          <span className="why">{fix.why}</span>
        )}
        {footer === undefined ? null : <span className="btns">{footer}</span>}
      </div>
    </section>
  );
}
