// A ghost drawn inline, with a name for assistive tech. A text label always sits beside it (spec 3,
// Requirement 10, criterion 10). No xmlns attribute and no external reference.
//
// Tile form (design.md, "Shared pieces" and "Workbook map"): the marker box (`ghost-tile`, 20 by 18
// units, 4px radius from tokens) holds a backing rect (`ghost-backing`, sized and filled by CSS, because
// a nested svg paints no CSS background) and then the ghost icon (`ghost-icon`, 12 by 12). The icon sits centred
// in the box through its x and y attributes. Inline form: the ghost icon alone (`ghost-inline`).

import { MARKER_HEIGHT, MARKER_WIDTH } from './tileShapes';

// The width and height attributes give the nested svg an explicit viewport. CSS width and height alone
// do not constrain the viewport of an svg that has a viewBox, so the viewBox then scaled to the map.
export interface GhostMarkerProps {
  name: string;
  size?: 'tile' | 'inline';
}

const GHOST_PATH = 'M3 14 V7 A5 5 0 0 1 13 7 V14 L11 12.5 L9.5 14 L8 12.5 L6.5 14 L5 12.5 Z';

/** The ghost shape alone, in a 16 by 16 box. The Map_Key's Broken swatch draws it as the map does. */
export function GhostDrawing(): React.JSX.Element {
  return (
    <>
      <path d={GHOST_PATH} fill="currentColor" />
      <circle className="ghost-eye" cx="6" cy="7" r="1.1" />
      <circle className="ghost-eye" cx="10" cy="7" r="1.1" />
    </>
  );
}

export function GhostMarker({ name, size = 'inline' }: GhostMarkerProps): React.JSX.Element {
  if (size === 'tile') {
    return (
      <svg
        className="ghost-marker ghost-tile"
        width={MARKER_WIDTH}
        height={MARKER_HEIGHT}
        viewBox={`0 0 ${MARKER_WIDTH} ${MARKER_HEIGHT}`}
        role="img"
        aria-label={name}
        focusable="false"
      >
        <rect className="ghost-backing" />
        <svg className="ghost-icon" x="4" y="3" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
          <GhostDrawing />
        </svg>
      </svg>
    );
  }
  return (
    <svg className="ghost-marker ghost-inline" viewBox="0 0 16 16" role="img" aria-label={name} focusable="false">
      <GhostDrawing />
    </svg>
  );
}
