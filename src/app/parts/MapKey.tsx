// The Map_Key (spec 3, Requirement 10, criterion 8): the five tile classes in order, drawn with the
// same classes as the tiles. It also holds the `defs` with the `pattern` elements that the tile
// fills point to by same-document fragment (design, "Part 2a open question 1 answered"). No `xmlns`
// attribute, no `style` attribute and no external reference.

import { GhostDrawing } from './GhostMarker';
import { CELL, TILE_ORDER, TILE_SHAPES } from './tileShapes';

export function MapKey(): React.JSX.Element {
  return (
    <div className="map-key">
      {/* The patterns live here once. The svg is not `display: none`, which would stop browsers drawing them. */}
      <svg className="map-defs" aria-hidden="true" focusable="false">
        <defs>
          <pattern id="pat-input" width="6" height="6" patternUnits="userSpaceOnUse">
            <rect className="pat-input-back" width="6" height="6" />
            <path className="pat-input-mark" d="M0 6 L6 0" />
          </pattern>
          <pattern id="pat-cannot-test" width="6" height="6" patternUnits="userSpaceOnUse">
            <rect className="pat-cannot-test-back" width="6" height="6" />
            <path className="pat-cannot-test-mark" d="M0 0 L6 6 M6 0 L0 6" />
          </pattern>
          <pattern id="pat-testable" width="6" height="6" patternUnits="userSpaceOnUse">
            <rect className="pat-testable-back" width="6" height="6" />
          </pattern>
          <pattern id="pat-typed" width="6" height="6" patternUnits="userSpaceOnUse">
            <rect className="pat-typed-back" width="6" height="6" />
            <circle className="pat-typed-mark" cx="3" cy="3" r="1" />
          </pattern>
        </defs>
      </svg>
      <ul className="map-key-list" aria-label="Map key">
        {TILE_ORDER.map((cls) => (
          <li key={cls} className="map-key-item">
            <svg className="map-key-swatch" viewBox={`0 0 ${CELL} ${CELL}`} aria-hidden="true" focusable="false">
              <rect className={`tile tile-${cls}`} x={0} y={0} width={CELL} height={CELL} />
              {cls === 'broken' ? (
                // The shape that sets Broken apart from the solid Testable swatch: the ghost of the map.
                <svg className="ghost-icon" x={1} y={1} width={CELL - 2} height={CELL - 2} viewBox="0 0 16 16">
                  <GhostDrawing />
                </svg>
              ) : null}
            </svg>
            {TILE_SHAPES[cls].name}
          </li>
        ))}
      </ul>
    </div>
  );
}
