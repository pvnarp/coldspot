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

// Lists the manifest, the only source of samples. Each card is one button (Requirement 39, criterion 1):
// its name is the title (aria-label, so the tag and description do not join into it), and the
// description is its aria-describedby. The inner parts are spans: a button holds phrasing content only.
export function SampleList({ onOpenSample, disabled, exclude }: SampleListProps): React.JSX.Element {
  return (
    <ul className="samples">
      {SAMPLE_WORKBOOKS.filter((sample) => sample.id !== exclude).map((sample) => (
        <li key={sample.id}>
          <button
            type="button"
            className="sample"
            disabled={disabled}
            aria-label={sample.label}
            aria-describedby={`sample-desc-${sample.id}`}
            onClick={() => onOpenSample(sample.id)}
          >
            <span className="sn">{sample.label}</span>
            <span className="src">{SAMPLE_LABEL}</span>
            <span className="sd" id={`sample-desc-${sample.id}`}>
              {sample.description}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
