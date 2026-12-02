// The Probe_Range line (spec 3, Requirement 6, criterion 6): "Try values for {cell} from [min] to
// [max] in steps of [step]." or "Try refund amounts from ...", with three required number fields and
// no default value (spec 2 criterion 1.8). `lead` is the text before "from".

export type RangeField = 'from' | 'to' | 'step';

export interface RangeFieldsProps {
  lead: string;
  from: string;
  to: string;
  step: string;
  onChange(patch: Partial<Record<RangeField, string>>): void;
  invalid?: RangeField[];
  /** The ids of the Fix_Hints of these fields, set as `aria-describedby` on each field at fault (Requirement 7, criterion 9). */
  hintId?: string;
}

export function RangeFields({ lead, from, to, step, onChange, invalid = [], hintId }: RangeFieldsProps): React.JSX.Element {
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
    <p className="range-fields">
      {lead} from {field('from', from, 'smallest')} to {field('to', to, 'largest')} in steps of{' '}
      {field('step', step, 'step')}.
    </p>
  );
}
