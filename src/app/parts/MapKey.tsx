// The Map_Key as the mock's `.maplegend` (spec cold-read-design, Requirement 32, item 4): Typed input,
// Formula, A rule moves it, A rule watches it, and Broke a rule, or Held on the All clear card. The
// swatches are flat boxes drawn by CSS classes `k-t`, `k-f`, `k-mv`, `k-w`, `k-gh` and `k-ok`, with no
// pattern, no svg and no `style` attribute.

export interface MapKeyProps {
  /** True on the All clear card: the last entry reads Held. */
  allClear?: boolean;
}

export function MapKey({ allClear = false }: MapKeyProps): React.JSX.Element {
  return (
    <ul className="maplegend" aria-label="Map key">
      <li>
        <b className="k-t" aria-hidden="true" />
        Typed input
      </li>
      <li>
        <b className="k-f" aria-hidden="true" />
        Formula
      </li>
      <li>
        <b className="k-mv" aria-hidden="true" />
        A rule moves it
      </li>
      <li>
        <b className="k-w" aria-hidden="true" />
        A rule watches it
      </li>
      {allClear ? (
        <li>
          <b className="k-ok" aria-hidden="true" />
          Held
        </li>
      ) : (
        <li>
          <b className="k-gh" aria-hidden="true" />
          Broke a rule
        </li>
      )}
    </ul>
  );
}
