// One Rule_Template card (spec 3, design "Step 2", Requirement 6, criteria 4 to 8 and 14). The slot
// text lives in this component's own state, so it is kept while the card is hidden (`data-shown`
// "false") and the card stays mounted. Slots render in sentence order, so the focus order follows
// the sentence. The live sentence is spec 2's `ruleSentence` for a draft that binds.
// Props beyond the design's `{ template, sheets, initial, onSubmit }`: `index` (to bind the draft),
// `shown`, and `initialSlots` (slot text to start from, for Change and a return from the Fix_Screen).
// Task 10.3: `fix` is the Fix_Screen's form mode (aria-invalid and hint links on the card).

import { useState } from 'react';
import { validateBinding } from '../../rules/binding/validate';
import type { CellIndex } from '../../rules/cellIndex';
import { noNumberFormats } from '../../rules/number/source';
import { ruleSentence } from '../../rules/sentence/ruleSentence';
import type { RuleSpec } from '../../rules/types';
import { buildSpec, slotsOf } from '../guided/templates';
import type { TemplateDef } from '../guided/templates';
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
}

export function RuleTemplate({ template, sheets, index, shown, initialSlots, fix, onSubmit }: RuleTemplateProps): React.JSX.Element {
  const [typed, setTyped] = useState<Record<string, string>>(initialSlots ?? {});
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

  return (
    <section className="template-card sentence-card" role="group" aria-label={template.label} data-shown={shown ? 'true' : 'false'}>
      <h3>{template.label}</h3>
      <p className="template-sentence-parts">
        {template.parts.map((part, i) =>
          'text' in part ? (
            <span key={i}>{part.text}</span>
          ) : (
            <span key={i}>
              {part.slot.kind === 'number' ? (
                <input
                  type="text"
                  aria-label={part.slot.role}
                  placeholder={part.slot.placeholder}
                  value={typed[part.slot.id] ?? ''}
                  {...(fault(part.slot.id).invalid ? { 'aria-invalid': true } : {})}
                  {...(fault(part.slot.id).hintId === undefined ? {} : { 'aria-describedby': fault(part.slot.id).hintId })}
                  onChange={(e) => set(part.slot.id, e.target.value)}
                />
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
      {template.probes.map((probe) => {
        const cellText = probe.cellSlot === null ? '' : (typed[probe.cellSlot] ?? '').trim();
        const lead =
          probe.cellSlot === null ? 'Try refund amounts' : `Try values for ${cellText === '' ? 'the cell' : cellText}`;
        return (
          <RangeFields
            key={probe.id}
            lead={lead}
            from={typed[`${probe.id}.min`] ?? ''}
            to={typed[`${probe.id}.max`] ?? ''}
            step={typed[`${probe.id}.step`] ?? ''}
            {...(fault(`${probe.id}.range`).invalid
              ? { invalid: [...(fix?.fields?.[`${probe.id}.range`] ?? (['from', 'to', 'step'] as RangeField[]))] }
              : {})}
            {...(fault(`${probe.id}.range`).hintId === undefined ? {} : { hintId: fault(`${probe.id}.range`).hintId })}
            onChange={(patch) => {
              if (patch.from !== undefined) set(`${probe.id}.min`, patch.from);
              if (patch.to !== undefined) set(`${probe.id}.max`, patch.to);
              if (patch.step !== undefined) set(`${probe.id}.step`, patch.step);
            }}
          />
        );
      })}
      {sentence === null ? null : <p className="template-sentence">{sentence}</p>}
      {fix === undefined ? (
        <button type="button" className="add-rule" onClick={() => onSubmit(buildSpec(template.id, full()), full())}>
          Add rule
        </button>
      ) : null}
    </section>
  );
}
