import { useState } from 'react';
import type { FormEvent } from 'react';
import type {
  CellInput,
  InputListEntry,
  ProbeRangeInput,
  Rule,
  RuleId,
  RuleSpec,
  RangeInput,
} from '../rules/types';

// The rule editor (task 23.2). It collects text, turns it into a RuleSpec and hands the spec to the
// caller. Cell and range text goes through as typed. Nothing is checked here: `validateBinding`
// does that, so a bad entry shows as Not_Run after a Check and never as a status while editing.
// No Probe_Range field has a default value (Requirement 1, criterion 8).

type Kind = 'unchanged' | 'direction' | 'bounds' | 'totals';
type Pattern = 'resort' | 'offsettingPair';

interface CellDraft {
  sheet: string;
  address: string;
}
interface RangeDraft {
  sheet: string;
  range: string;
}
interface ProbeDraft {
  min: string;
  max: string;
  resolution: string;
}
interface InputDraft extends RangeDraft {
  probe: ProbeDraft;
}

interface Draft {
  kind: Kind;
  pattern: Pattern;
  watched: CellDraft;
  sortBlock: RangeDraft;
  base: CellDraft;
  baseProbe: ProbeDraft;
  refund: CellDraft;
  rebooking: CellDraft;
  refundAmount: ProbeDraft;
  directionInput: CellDraft;
  directionProbe: ProbeDraft;
  lower: string;
  upper: string;
  total: CellDraft;
  rows: RangeDraft[];
  inputs: InputDraft[];
  /** Carried from the rule being edited, for the two variants that have the field. */
  money?: boolean;
}

const blankCell = (): CellDraft => ({ sheet: '', address: '' });
const blankRange = (): RangeDraft => ({ sheet: '', range: '' });
const blankProbe = (): ProbeDraft => ({ min: '', max: '', resolution: '' });
const blankInput = (): InputDraft => ({ ...blankRange(), probe: blankProbe() });

function blankDraft(): Draft {
  return {
    kind: 'direction',
    pattern: 'resort',
    watched: blankCell(),
    sortBlock: blankRange(),
    base: blankCell(),
    baseProbe: blankProbe(),
    refund: blankCell(),
    rebooking: blankCell(),
    refundAmount: blankProbe(),
    directionInput: blankCell(),
    directionProbe: blankProbe(),
    lower: '',
    upper: '',
    total: blankCell(),
    rows: [blankRange()],
    inputs: [blankInput()],
  };
}

// ---- Spec to draft (to edit an existing rule) ----

const cellDraft = (c: CellInput): CellDraft => ({ sheet: c.sheet, address: c.address });
const rangeDraft = (r: RangeInput): RangeDraft => ({ sheet: r.sheet, range: r.range });
const probeDraft = (p: ProbeRangeInput | undefined): ProbeDraft =>
  p === undefined
    ? blankProbe()
    : { min: String(p.min), max: String(p.max), resolution: String(p.resolution) };
const inputDraft = (e: InputListEntry): InputDraft => ({
  ...rangeDraft(e.target),
  probe: probeDraft(e.probe),
});

function draftOf(spec: RuleSpec): Draft {
  const draft = blankDraft();
  switch (spec.kind) {
    case 'unchanged':
      draft.kind = 'unchanged';
      draft.pattern = spec.pattern;
      draft.watched = cellDraft(spec.watched);
      if (spec.pattern === 'resort') {
        draft.sortBlock = rangeDraft(spec.sortBlock);
      } else {
        draft.base = cellDraft(spec.base.cell);
        draft.baseProbe = probeDraft(spec.base.probe);
        draft.refund = cellDraft(spec.refund);
        draft.rebooking = cellDraft(spec.rebooking);
        draft.refundAmount = probeDraft(spec.refundAmount);
        if (spec.money !== undefined) draft.money = spec.money;
      }
      return draft;
    case 'direction':
      draft.kind = 'direction';
      draft.directionInput = cellDraft(spec.input.cell);
      draft.directionProbe = probeDraft(spec.input.probe);
      draft.watched = cellDraft(spec.watched);
      return draft;
    case 'bounds':
      draft.kind = 'bounds';
      draft.watched = cellDraft(spec.watched);
      draft.lower = String(spec.lower);
      draft.upper = String(spec.upper);
      draft.inputs = spec.inputs.map(inputDraft);
      return draft;
    case 'totals':
      draft.kind = 'totals';
      draft.total = cellDraft(spec.total);
      draft.rows = spec.rows.map(rangeDraft);
      draft.inputs = spec.inputs.map(inputDraft);
      if (spec.money !== undefined) draft.money = spec.money;
      return draft;
  }
}

// ---- Draft to spec ----

// A blank or unreadable number becomes NaN, which `validateBinding` rejects as not finite.
function numberOf(text: string): number {
  return text.trim() === '' ? Number.NaN : Number(text);
}

// A probe with all three fields blank is left out, so validation reports the missing Probe_Range.
function probeOf(p: ProbeDraft): ProbeRangeInput | undefined {
  if (p.min.trim() === '' && p.max.trim() === '' && p.resolution.trim() === '') return undefined;
  return { min: numberOf(p.min), max: numberOf(p.max), resolution: numberOf(p.resolution) };
}

function nonEmpty<T>(items: readonly T[], empty: T): [T, ...T[]] {
  const [first, ...rest] = items;
  return first === undefined ? [empty] : [first, ...rest];
}

function entryOf(d: InputDraft): InputListEntry {
  const probe = probeOf(d.probe);
  const target: RangeInput = { sheet: d.sheet, range: d.range };
  return probe === undefined ? { target } : { target, probe };
}

function specOf(d: Draft): RuleSpec {
  switch (d.kind) {
    case 'unchanged': {
      if (d.pattern === 'resort') {
        return { kind: 'unchanged', pattern: 'resort', watched: { ...d.watched }, sortBlock: { ...d.sortBlock } };
      }
      const baseProbe = probeOf(d.baseProbe);
      const refundAmount = probeOf(d.refundAmount);
      const base = { cell: { ...d.base } };
      return {
        kind: 'unchanged',
        pattern: 'offsettingPair',
        watched: { ...d.watched },
        base: baseProbe === undefined ? base : { ...base, probe: baseProbe },
        refund: { ...d.refund },
        rebooking: { ...d.rebooking },
        ...(refundAmount === undefined ? {} : { refundAmount }),
        ...(d.money === undefined ? {} : { money: d.money }),
      };
    }
    case 'direction': {
      const probe = probeOf(d.directionProbe);
      const cell = { ...d.directionInput };
      return {
        kind: 'direction',
        input: probe === undefined ? { cell } : { cell, probe },
        watched: { ...d.watched },
      };
    }
    case 'bounds':
      return {
        kind: 'bounds',
        watched: { ...d.watched },
        lower: numberOf(d.lower),
        upper: numberOf(d.upper),
        inputs: nonEmpty(d.inputs.map(entryOf), { target: { sheet: '', range: '' } }),
      };
    case 'totals':
      return {
        kind: 'totals',
        total: { ...d.total },
        rows: nonEmpty(
          d.rows.map((r) => ({ sheet: r.sheet, range: r.range })),
          { sheet: '', range: '' },
        ),
        inputs: nonEmpty(d.inputs.map(entryOf), { target: { sheet: '', range: '' } }),
        ...(d.money === undefined ? {} : { money: d.money }),
      };
  }
}

// ---- Small field components ----

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

function TextField({ label, value, onChange }: TextFieldProps): React.JSX.Element {
  return (
    <label>
      {label}{' '}
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

interface CellFieldsProps {
  label: string;
  value: CellDraft;
  onChange: (value: CellDraft) => void;
}

function CellFields({ label, value, onChange }: CellFieldsProps): React.JSX.Element {
  return (
    <fieldset>
      <legend>{label}</legend>
      <TextField label={`${label} sheet`} value={value.sheet} onChange={(sheet) => onChange({ ...value, sheet })} />
      <TextField label={`${label} cell`} value={value.address} onChange={(address) => onChange({ ...value, address })} />
    </fieldset>
  );
}

interface RangeFieldsProps {
  label: string;
  value: RangeDraft;
  onChange: (value: RangeDraft) => void;
}

function RangeFields({ label, value, onChange }: RangeFieldsProps): React.JSX.Element {
  return (
    <>
      <TextField label={`${label} sheet`} value={value.sheet} onChange={(sheet) => onChange({ ...value, sheet })} />
      <TextField label={`${label} cells`} value={value.range} onChange={(range) => onChange({ ...value, range })} />
    </>
  );
}

interface ProbeFieldsProps {
  label: string;
  value: ProbeDraft;
  onChange: (value: ProbeDraft) => void;
}

function ProbeFields({ label, value, onChange }: ProbeFieldsProps): React.JSX.Element {
  return (
    <>
      <TextField label={`${label} min`} value={value.min} onChange={(min) => onChange({ ...value, min })} />
      <TextField label={`${label} max`} value={value.max} onChange={(max) => onChange({ ...value, max })} />
      <TextField
        label={`${label} resolution`}
        value={value.resolution}
        onChange={(resolution) => onChange({ ...value, resolution })}
      />
    </>
  );
}

interface ListProps<T> {
  title: string;
  singular: string;
  items: T[];
  blank: () => T;
  onChange: (items: T[]) => void;
  render: (item: T, index: number, set: (item: T) => void) => React.JSX.Element;
}

function ListFields<T>({ title, singular, items, blank, onChange, render }: ListProps<T>): React.JSX.Element {
  return (
    <fieldset>
      <legend>{title}</legend>
      {items.map((item, index) => (
        <div key={index}>
          {render(item, index, (next) => onChange(items.map((x, i) => (i === index ? next : x))))}
          <button
            type="button"
            disabled={items.length <= 1}
            onClick={() => onChange(items.filter((_, i) => i !== index))}
          >
            {`Remove ${singular} ${index + 1}`}
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...items, blank()])}>
        {`Add ${singular}`}
      </button>
    </fieldset>
  );
}

// ---- The editor ----

export interface RuleEditorProps {
  /** False while no workbook is loaded: nothing can be added then. */
  hasWorkbook: boolean;
  /** Set to change or remove an existing rule (a Bundled_Rule too). Left out to add a new rule. */
  rule?: Rule;
  onAdd: (spec: RuleSpec) => void;
  onChange: (id: RuleId, spec: RuleSpec) => void;
  onRemove: (id: RuleId) => void;
}

export function RuleEditor({ hasWorkbook, rule, onAdd, onChange, onRemove }: RuleEditorProps): React.JSX.Element {
  const [draft, setDraft] = useState<Draft>(() => (rule === undefined ? blankDraft() : draftOf(rule.spec)));
  const patch = (changes: Partial<Draft>): void => setDraft((d) => ({ ...d, ...changes }));
  // A change of kind drops the money flag: it belongs to the rule being edited, and the other
  // kinds (a generic Totals_Rule included) are unflagged (guided-check-ui Requirement 11, criterion 1).
  const changeKind = (kind: Kind): void =>
    setDraft((d) => {
      const next: Draft = { ...d, kind };
      delete next.money;
      return next;
    });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (rule !== undefined) {
      onChange(rule.id, specOf(draft));
    } else if (hasWorkbook) {
      onAdd(specOf(draft));
      setDraft(blankDraft());
    }
  };

  const inputsList = (
    <ListFields
      title="Input cells"
      singular="input cell"
      items={draft.inputs}
      blank={blankInput}
      onChange={(inputs) => patch({ inputs })}
      render={(item, index, set) => (
        <>
          <RangeFields label={`Input ${index + 1}`} value={item} onChange={(r) => set({ ...item, ...r })} />
          <ProbeFields
            label={`Input ${index + 1} probe`}
            value={item.probe}
            onChange={(probe) => set({ ...item, probe })}
          />
        </>
      )}
    />
  );

  return (
    <form onSubmit={submit} aria-label={rule === undefined ? 'New rule' : `Rule ${rule.id}`}>
      <label>
        Kind{' '}
        <select value={draft.kind} onChange={(e) => changeKind(e.target.value as Kind)}>
          <option value="unchanged">Unchanged</option>
          <option value="direction">Direction</option>
          <option value="bounds">Bounds</option>
          <option value="totals">Totals</option>
        </select>
      </label>

      {draft.kind === 'unchanged' && (
        <label>
          Pattern{' '}
          <select value={draft.pattern} onChange={(e) => patch({ pattern: e.target.value as Pattern })}>
            <option value="resort">Re-sort rows</option>
            <option value="offsettingPair">Offsetting refund and rebooking</option>
          </select>
        </label>
      )}

      {draft.kind !== 'totals' && (
        <CellFields label="Watched cell" value={draft.watched} onChange={(watched) => patch({ watched })} />
      )}

      {draft.kind === 'unchanged' && draft.pattern === 'resort' && (
        <fieldset>
          <legend>Sort block</legend>
          <RangeFields label="Sort block" value={draft.sortBlock} onChange={(sortBlock) => patch({ sortBlock })} />
        </fieldset>
      )}

      {draft.kind === 'unchanged' && draft.pattern === 'offsettingPair' && (
        <>
          <CellFields label="Base cell" value={draft.base} onChange={(base) => patch({ base })} />
          <ProbeFields label="Base cell probe" value={draft.baseProbe} onChange={(baseProbe) => patch({ baseProbe })} />
          <CellFields label="Refund cell" value={draft.refund} onChange={(refund) => patch({ refund })} />
          <CellFields label="Rebooking cell" value={draft.rebooking} onChange={(rebooking) => patch({ rebooking })} />
          <ProbeFields
            label="Refund amount probe"
            value={draft.refundAmount}
            onChange={(refundAmount) => patch({ refundAmount })}
          />
        </>
      )}

      {draft.kind === 'direction' && (
        <>
          <CellFields
            label="Input cell"
            value={draft.directionInput}
            onChange={(directionInput) => patch({ directionInput })}
          />
          <ProbeFields
            label="Input cell probe"
            value={draft.directionProbe}
            onChange={(directionProbe) => patch({ directionProbe })}
          />
        </>
      )}

      {draft.kind === 'bounds' && (
        <>
          <TextField label="Lower value" value={draft.lower} onChange={(lower) => patch({ lower })} />
          <TextField label="Upper value" value={draft.upper} onChange={(upper) => patch({ upper })} />
          {inputsList}
        </>
      )}

      {draft.kind === 'totals' && (
        <>
          <CellFields label="Total cell" value={draft.total} onChange={(total) => patch({ total })} />
          <ListFields
            title="Row cells"
            singular="row cells entry"
            items={draft.rows}
            blank={blankRange}
            onChange={(rows) => patch({ rows })}
            render={(item, index, set) => <RangeFields label={`Row ${index + 1}`} value={item} onChange={set} />}
          />
          {inputsList}
        </>
      )}

      {rule === undefined ? (
        <button type="submit" disabled={!hasWorkbook}>
          Add rule
        </button>
      ) : (
        <>
          <button type="submit">Change rule</button>
          <button type="button" onClick={() => onRemove(rule.id)}>
            Remove rule
          </button>
        </>
      )}
    </form>
  );
}
