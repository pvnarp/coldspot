// The Compare_Row of the Finding_Detail (spec 3, Requirement 13, criteria 5 and 6): two `dl` blocks,
// "before" and "after". The caller writes every figure. Side by side or stacked is a CSS media query only.

export interface CompareSideView {
  title: string;
  rows: { label: string; value: string }[];
  watched: { label: string; value: string } | null;
}

export interface CompareRowProps {
  before: CompareSideView;
  after: CompareSideView;
}

function Side({ side }: { side: CompareSideView }): React.JSX.Element {
  return (
    <section className="compare-side" aria-label={side.title}>
      <h3 className="compare-title">{side.title}</h3>
      <dl className="compare-list">
        {side.rows.map((row) => (
          <div key={row.label} className="compare-line">
            <dt data-workbook>{row.label}</dt>
            <dd data-workbook>{row.value}</dd>
          </div>
        ))}
        {side.watched === null ? null : (
          <div className="compare-line compare-watched">
            <dt data-workbook>{side.watched.label}</dt>
            <dd data-workbook>{side.watched.value}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

export function CompareRow({ before, after }: CompareRowProps): React.JSX.Element {
  return (
    <div className="compare-row">
      <Side side={before} />
      <Side side={after} />
    </div>
  );
}
