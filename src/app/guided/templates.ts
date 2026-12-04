// The five Rule_Templates of the Say_Screen (spec 3, design "Step 2", Requirement 6). Pure: no React,
// no storage. Each template holds its sentence as ordered parts, its Probe_Range lines, its `money`
// value and a builder from slot text to a `RuleSpec`. The draft-to-spec code of `RuleEditor.tsx` is
// rewritten here, not shared, so the retired editor stays untouched (design, open question 3).
//
// Slot text is held in a flat record. A cell or range slot `x` has its text at `x` and its sheet at
// `x.sheet`. A Probe_Range `p` has `p.min`, `p.max` and `p.step`. Text goes through as typed: the
// binding check of spec 2 judges it, never this file.

import type { InputListEntry, ProbeRangeInput, RuleSpec } from '../../rules/types';
import { splitSheetText } from './slotSheet';

export type TemplateId = 'offsetting_pair' | 'direction' | 'bounds' | 'totals' | 'resort';

export type SlotKind = 'cell' | 'range' | 'number';

export interface SlotDef {
  id: string;
  /** The accessible name of the slot, for example "Watched cell". */
  role: string;
  kind: SlotKind;
  /** An example, shown as the placeholder. */
  placeholder: string;
}

export type SentencePart = { text: string } | { slot: SlotDef };

/** One Probe_Range line. `cellSlot` names the slot whose text leads the line, or null for refund amounts. */
export interface ProbeDef {
  id: string;
  cellSlot: string | null;
}

export interface TemplateDef {
  id: TemplateId;
  /** The kind name used in the card heading and the picker. */
  label: string;
  parts: SentencePart[];
  probes: ProbeDef[];
  /** Absent for the generic totals template (Requirement 11, criterion 1). */
  money?: boolean;
}

const cell = (id: string, role: string, placeholder: string): SentencePart => ({
  slot: { id, role, kind: 'cell', placeholder },
});
const range = (id: string, role: string, placeholder: string): SentencePart => ({
  slot: { id, role, kind: 'range', placeholder },
});
const number = (id: string, role: string, placeholder: string): SentencePart => ({
  slot: { id, role, kind: 'number', placeholder },
});
const text = (value: string): SentencePart => ({ text: value });

/** In the order of Requirement 6, criteria 2 and 3. */
export const TEMPLATES: readonly TemplateDef[] = [
  {
    id: 'offsetting_pair',
    label: 'Unchanged when a refund is offset',
    parts: [
      cell('watched', 'Watched cell', 'F2'),
      text(' should stay the same when '),
      cell('refund', 'Refund cell', 'C2'),
      text(' refunds an amount and '),
      cell('rebooking', 'Rebooking cell', 'D2'),
      text(' rebooks the same amount, with '),
      cell('base', 'Base cell', 'B2'),
      text(' as the base.'),
    ],
    probes: [
      { id: 'base', cellSlot: 'base' },
      { id: 'refund', cellSlot: null },
    ],
    money: true,
  },
  {
    id: 'direction',
    label: 'Never goes down',
    parts: [
      cell('watched', 'Watched cell', 'E12'),
      text(' should never go down when '),
      cell('input', 'Input cell', 'B2'),
      text(' goes up.'),
    ],
    probes: [{ id: 'input', cellSlot: 'input' }],
    money: false,
  },
  {
    id: 'bounds',
    label: 'Stays between two numbers',
    parts: [
      cell('watched', 'Watched cell', 'E2'),
      text(' should stay between '),
      number('lower', 'Lower value', '0'),
      text(' and '),
      number('upper', 'Upper value', '100'),
      text(', inclusive, when '),
      range('inputs', 'Input cells', 'B2:B9'),
      text(' change.'),
    ],
    probes: [{ id: 'inputs', cellSlot: 'inputs' }],
    money: false,
  },
  {
    id: 'totals',
    label: 'Equals the sum of rows',
    parts: [
      cell('total', 'Total cell', 'B10'),
      text(' should equal the sum of '),
      range('rows', 'Row cells', 'B2:B9'),
      text(' when '),
      range('inputs', 'Input cells', 'C2:C9'),
      text(' change.'),
    ],
    probes: [{ id: 'inputs', cellSlot: 'inputs' }],
  },
  {
    id: 'resort',
    label: 'Unchanged when rows are re-sorted',
    parts: [
      cell('watched', 'Watched cell', 'D2'),
      text(' should stay the same when the rows of '),
      range('sortBlock', 'Sort block', 'A2:C20'),
      text(' are re-sorted.'),
    ],
    probes: [],
    money: false,
  },
];

export function isTemplateId(value: string): value is TemplateId {
  return TEMPLATES.some((t) => t.id === value);
}

export function templateOf(id: TemplateId): TemplateDef {
  const found = TEMPLATES.find((t) => t.id === id);
  if (found === undefined) throw new Error(`no template ${id}`);
  return found;
}

/** The words around the slots, in order. */
export function sentenceWords(template: TemplateDef): string[] {
  return template.parts.flatMap((p) => ('text' in p ? [p.text] : []));
}

/** The slots of a template in sentence order. */
export function slotsOf(template: TemplateDef): SlotDef[] {
  return template.parts.flatMap((p) => ('slot' in p ? [p.slot] : []));
}

// ---- Slot text to spec ----

type Slots = Readonly<Record<string, string>>;

const at = (slots: Slots, key: string): string => slots[key] ?? '';
// A slot's text may name its sheet ("Tracker!B20"); a bare address uses the slot's chosen sheet.
const cellOf = (slots: Slots, id: string): { sheet: string; address: string } => {
  const split = splitSheetText(at(slots, id));
  return { sheet: split.sheet ?? at(slots, `${id}.sheet`), address: split.rest };
};
const rangeOf = (slots: Slots, id: string): { sheet: string; range: string } => {
  const split = splitSheetText(at(slots, id));
  return { sheet: split.sheet ?? at(slots, `${id}.sheet`), range: split.rest };
};

// A blank or unreadable number becomes NaN, which `validateBinding` rejects as not finite.
function numberOf(value: string): number {
  return value.trim() === '' ? Number.NaN : Number(value);
}

// A probe with all three fields blank is left out, so validation reports the missing Probe_Range.
function probeOf(slots: Slots, id: string): ProbeRangeInput | undefined {
  const min = at(slots, `${id}.min`);
  const max = at(slots, `${id}.max`);
  const step = at(slots, `${id}.step`);
  if (min.trim() === '' && max.trim() === '' && step.trim() === '') return undefined;
  return { min: numberOf(min), max: numberOf(max), resolution: numberOf(step) };
}

function entryOf(slots: Slots, id: string): InputListEntry {
  const probe = probeOf(slots, id);
  const target = rangeOf(slots, id);
  return probe === undefined ? { target } : { target, probe };
}

/** `money` is copied only into an `offsettingPair` spec. No other spec gets the key. */
export function buildSpec(id: TemplateId, slots: Slots): RuleSpec {
  switch (id) {
    case 'resort':
      return {
        kind: 'unchanged',
        pattern: 'resort',
        watched: cellOf(slots, 'watched'),
        sortBlock: rangeOf(slots, 'sortBlock'),
      };
    case 'offsetting_pair': {
      const baseProbe = probeOf(slots, 'base');
      const refundAmount = probeOf(slots, 'refund');
      const base = { cell: cellOf(slots, 'base') };
      const money = templateOf(id).money;
      return {
        kind: 'unchanged',
        pattern: 'offsettingPair',
        watched: cellOf(slots, 'watched'),
        base: baseProbe === undefined ? base : { ...base, probe: baseProbe },
        refund: cellOf(slots, 'refund'),
        rebooking: cellOf(slots, 'rebooking'),
        ...(refundAmount === undefined ? {} : { refundAmount }),
        ...(money === undefined ? {} : { money }),
      };
    }
    case 'direction': {
      const probe = probeOf(slots, 'input');
      const cellInput = cellOf(slots, 'input');
      return {
        kind: 'direction',
        input: probe === undefined ? { cell: cellInput } : { cell: cellInput, probe },
        watched: cellOf(slots, 'watched'),
      };
    }
    case 'bounds':
      return {
        kind: 'bounds',
        watched: cellOf(slots, 'watched'),
        lower: numberOf(at(slots, 'lower')),
        upper: numberOf(at(slots, 'upper')),
        inputs: [entryOf(slots, 'inputs')],
      };
    case 'totals':
      return {
        kind: 'totals',
        total: cellOf(slots, 'total'),
        rows: [rangeOf(slots, 'rows')],
        inputs: [entryOf(slots, 'inputs')],
      };
  }
}

// ---- Spec to slot text (to change an existing rule) ----

function put(out: Record<string, string>, id: string, c: { sheet: string; address: string }): void {
  out[id] = c.address;
  out[`${id}.sheet`] = c.sheet;
}
function putRange(out: Record<string, string>, id: string, r: { sheet: string; range: string }): void {
  out[id] = r.range;
  out[`${id}.sheet`] = r.sheet;
}
function putProbe(out: Record<string, string>, id: string, p: ProbeRangeInput | undefined): void {
  if (p === undefined) return;
  const show = (n: number): string => (Number.isFinite(n) ? String(n) : '');
  out[`${id}.min`] = show(p.min);
  out[`${id}.max`] = show(p.max);
  out[`${id}.step`] = show(p.resolution);
}

/**
 * Puts back the list entries a card cannot show. A rule with several input entries or row ranges
 * (the Step 3 bridge and the bundled rules can make them) shows its first entry only, because the card
 * has one slot for each list. When such a rule is changed, `built` holds the first entries as typed,
 * and the entries after the first are carried over unchanged from `original`, so the rule keeps its
 * whole binding (spec 2, criterion 3.2; spec 3, criterion 1.8). A spec of another kind, or of another
 * kind than `original`, comes back as it is.
 */
export function keepListEntries(original: RuleSpec, built: RuleSpec): RuleSpec {
  if (original.kind === 'bounds' && built.kind === 'bounds') {
    return { ...built, inputs: [...built.inputs, ...original.inputs.slice(1)] };
  }
  if (original.kind === 'totals' && built.kind === 'totals') {
    return {
      ...built,
      rows: [...built.rows, ...original.rows.slice(1)],
      inputs: [...built.inputs, ...original.inputs.slice(1)],
    };
  }
  return built;
}

/**
 * The template that builds a spec and the slot text that rebuilds it. A rule with several input
 * entries or row ranges shows its first entry only: the card has one slot for each list. The caller
 * puts the other entries back with `keepListEntries`.
 */
export function slotsFromSpec(spec: RuleSpec): { templateId: TemplateId; slots: Record<string, string> } {
  const slots: Record<string, string> = {};
  switch (spec.kind) {
    case 'unchanged':
      if (spec.pattern === 'resort') {
        put(slots, 'watched', spec.watched);
        putRange(slots, 'sortBlock', spec.sortBlock);
        return { templateId: 'resort', slots };
      }
      put(slots, 'watched', spec.watched);
      put(slots, 'base', spec.base.cell);
      putProbe(slots, 'base', spec.base.probe);
      put(slots, 'refund', spec.refund);
      put(slots, 'rebooking', spec.rebooking);
      putProbe(slots, 'refund', spec.refundAmount);
      return { templateId: 'offsetting_pair', slots };
    case 'direction':
      put(slots, 'watched', spec.watched);
      put(slots, 'input', spec.input.cell);
      putProbe(slots, 'input', spec.input.probe);
      return { templateId: 'direction', slots };
    case 'bounds': {
      put(slots, 'watched', spec.watched);
      slots.lower = Number.isFinite(spec.lower) ? String(spec.lower) : '';
      slots.upper = Number.isFinite(spec.upper) ? String(spec.upper) : '';
      const first = spec.inputs[0];
      putRange(slots, 'inputs', first.target);
      putProbe(slots, 'inputs', first.probe);
      return { templateId: 'bounds', slots };
    }
    case 'totals': {
      put(slots, 'total', spec.total);
      putRange(slots, 'rows', spec.rows[0]);
      const first = spec.inputs[0];
      putRange(slots, 'inputs', first.target);
      putProbe(slots, 'inputs', first.probe);
      return { templateId: 'totals', slots };
    }
  }
}
