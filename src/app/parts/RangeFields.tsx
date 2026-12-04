// The Probe_Range line (spec 3, Requirement 6, criterion 6; spec cold-read-design, D3): three required
// number fields, from, to and step, with no default value (spec 2 criterion 1.8). `lead` names the
// range for a screen reader ("Try values for B19"), and `label` is the visible line over the three
// fields, as the Mock's `.fld` and `.fr.three`. The fields keep their accessible names
// ("{lead} smallest", "{lead} largest", "{lead} step").

export type RangeField = 'from' | 'to' | 'step';

export interface RangeFieldsProps {
  lead: string;
  /** The visible label, for example "Base amounts". Defaults to `lead`. */
  label?: string;
  from: string;
  to: string;
  step: string;
  onChange(patch: Partial<Record<RangeField, string>>): void;
  invalid?: RangeField[];
  /** The ids of the Fix_Hints of these fields, set as `aria-describedby` on each field at fault (Requirement 7, criterion 9). */
  hintId?: string;
  /** The `.err` lines under the fields, when they are at fault. The caller draws them. */
  error?: React.ReactNode;
}

export function RangeFields({ lead, label, from, to, step, onChange, invalid = [], hintId, error }: RangeFieldsProps): React.JSX.Element {
  const field = (key: RangeField, value: string, name: string): React.JSX.Element => (
    <input
      type="number"
      step="any"
      required
      aria-label={`${lead} ${name}`}
      value={value}
      {...(invalid.includes(key) ? { 'aria-invalid': true } : {})}
      {...(invalid.includes(key) && hintId !== undefined ? { 'aria-describedby': hintId } : {})}
      onChange={(e) => onChange({ [key]: e.target.value })}
    />
  );
  return (
    <div className="range-fields fld">
      <span>{`${label ?? lead}: from, to, step`}</span>
      <div className="fr three">
        {field('from', from, 'smallest')}
        {field('to', to, 'largest')}
        {field('step', step, 'step')}
      </div>
      {error === undefined ? null : error}
    </div>
  );
}
