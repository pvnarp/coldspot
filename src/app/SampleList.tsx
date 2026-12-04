import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import type { SampleId } from '../samples/manifest';

export interface SampleListProps {
  onOpenSample: (id: SampleId) => void;
  /** True while a load is in flight. */
  disabled: boolean;
  /** Leaves this sample out of the list (the Hero_Sample, which the Run_Sample_Button opens). */
  exclude?: SampleId;
}

// The label of 2.2, shown for each entry.
export const SAMPLE_LABEL = 'Invented test material';

// Lists the manifest, the only source of samples.
export function SampleList({ onOpenSample, disabled, exclude }: SampleListProps): React.JSX.Element {
  return (
    <ul className="samples">
      {SAMPLE_WORKBOOKS.filter((sample) => sample.id !== exclude).map((sample) => (
        <li key={sample.id} className="sample">
          <button type="button" className="sn" disabled={disabled} onClick={() => onOpenSample(sample.id)}>
            {sample.label}
          </button>
          <span className="src"> {SAMPLE_LABEL}</span>
          <p className="sd">{sample.description}</p>
        </li>
      ))}
    </ul>
  );
}
