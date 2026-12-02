// One Rule_Template card (spec 3, design "Step 2", Requirement 6, criteria 4 to 8 and 14). The slot
// text lives in this component's own state, so it is kept while the card is hidden (`data-shown`
// "false") and the card stays mounted. Slots render in sentence order, so the focus order follows
// the sentence. The live sentence is spec 2's `ruleSentence` for a draft that binds.
// Props beyond the design's `{ template, sheets, initial, onSubmit }`: `index` (to bind the draft),
// `shown`, and `initialSlots` (slot text to start from, for Change and a return from the Fix_Screen).
// The Fix_Screen's form mode (aria-invalid and hint links on the card) is task 10.3.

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

export interface RuleTemplateProps {
  template: TemplateDef;
  sheets: string[];
  index: CellIndex;
  shown: boolean;
  initialSlots?: Record<string, string>;
  /** Called with the built spec and the slot text as typed (sheets filled in). */
  onSubmit(spec: RuleSpec, slots: Record<string, string>): void;
}

export function RuleTemplate({ template, sheets, index, shown, initialSlots, onSubmit }: RuleTemplateProps): React.JSX.Element {
  const [typed, setTyped] = useState<Record<string, string>>(initialSlots ?? {});
  const slots = slotsOf(template);
  const sheetOf = (id: string): string => typed[`${id}.sheet`] ?? sheets[0] ?? '';

  // The text of every slot, with the sheet filled in for the cell and range slots.
  const full = (): Record<string, string> => {
    const out: Record<string, string> = { ...typed };
    for (const slot of slots) if (slot.kind !== 'number') out[`${slot.id}.sheet`] = sheetOf(slot.id);
    return out;
  };
  const set = (key: string, value: string): void => setTyped((now) => ({ ...now, [key]: value }));

  const filled =
    slots.every((s) => (typed[s.id] ?? '').trim() !== '') &&
    template.probes.every((p) => ['min', 'max', 'step'].every((k) => (typed[`${p.id}.${k}`] ?? '').trim() !== ''));
  let sentence: string | null = null;
  if (filled) {
    const result = validateBinding(buildSpec(template.id, full()), index);
    if (result.ok) sentence = ruleSentence(result.binding, noNumberFormats);
  }

  return (
    <section className="template-card" role="group" aria-label={template.label} data-shown={shown ? 'true' : 'false'}>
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
                  onChange={(e) => set(part.slot.id, e.target.value)}
                />
              ) : (
                <CellSlot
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
            onChange={(patch) => {
              if (patch.from !== undefined) set(`${probe.id}.min`, patch.from);
              if (patch.to !== undefined) set(`${probe.id}.max`, patch.to);
              if (patch.step !== undefined) set(`${probe.id}.step`, patch.step);
            }}
          />
        );
      })}
      {sentence === null ? null : <p className="template-sentence">{sentence}</p>}
      <button type="button" className="add-rule" onClick={() => onSubmit(buildSpec(template.id, full()), full())}>
        Add rule
      </button>
    </section>
  );
}
