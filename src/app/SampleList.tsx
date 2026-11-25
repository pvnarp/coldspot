import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import type { SampleId } from '../samples/manifest';

export interface SampleListProps {
  onOpenSample: (id: SampleId) => void;
  /** True while a load is in flight. */
  disabled: boolean;
}

// The label of 2.2, shown for each entry.
export const SAMPLE_LABEL = 'Invented test material';

// Lists the manifest, the only source of samples.
export function SampleList({ onOpenSample, disabled }: SampleListProps): React.JSX.Element {
  return (
    <ul>
      {SAMPLE_WORKBOOKS.map((sample) => (
        <li key={sample.id}>
          <button type="button" disabled={disabled} onClick={() => onOpenSample(sample.id)}>
            {sample.label}
          </button>
          <span> {SAMPLE_LABEL}</span>
          <p>{sample.description}</p>
        </li>
      ))}
    </ul>
  );
}
