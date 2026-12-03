// The one shared description of the five Map_Tile classes (spec 3, Requirement 10, criterion 8; design,
// "Workbook map model", Drawing). The Map_Key and the pattern definitions read it, so a class differs
// from the others by pattern as well as by colour, and the key cannot drift from the tiles. A class
// whose `pattern` is null is a solid fill; the fills themselves are in `screens.css`.

import type { TileClass } from '../../rules/view/mapTiles';

/** Units of one tile in an SVG `viewBox` (design, "Workbook map model", `CELL = 14`). */
export const CELL = 14;

/** In the order of Requirement 10, criterion 8. */
export const TILE_ORDER: readonly TileClass[] = ['broken', 'input', 'cannotTest', 'testable', 'typed'];

/** The marker box on a Broken tile, in tile units: the 20 by 18 token size of `tokens.css`. */
export const MARKER_WIDTH = 20;
export const MARKER_HEIGHT = 18;

/**
 * Where the marker box goes for the tile at `row` and `col` of a sheet drawn `cols` by `rows` tiles:
 * centred on the tile, then clamped so it stays inside the viewBox. A sheet narrower than the marker
 * puts it at 0, so the marker can still reach past the right or bottom edge there.
 */
/**
 * The side of the transparent hit region of a Broken tile at Phone_Width (Requirement 15.5), in
 * tile units. It equals `--size-tap` (2.75rem) at 16 px a rem; `phoneLayout.test.ts` pins that.
 */
export const HIT_SIZE = 44;

/** The top left corner of the hit region: centred on the tile, kept at 0 or more. */
export function hitOrigin(row: number, col: number, cols: number, rows: number): { x: number; y: number } {
  const x = col * CELL + (CELL - HIT_SIZE) / 2;
  const y = row * CELL + (CELL - HIT_SIZE) / 2;
  return {
    x: Math.max(0, Math.min(x, Math.max(0, cols * CELL - HIT_SIZE))),
    y: Math.max(0, Math.min(y, Math.max(0, rows * CELL - HIT_SIZE))),
  };
}

export function markerOrigin(row: number, col: number, cols: number, rows: number): { x: number; y: number } {
  const x = col * CELL + (CELL - MARKER_WIDTH) / 2;
  const y = row * CELL + (CELL - MARKER_HEIGHT) / 2;
  return {
    x: Math.max(0, Math.min(x, cols * CELL - MARKER_WIDTH)),
    y: Math.max(0, Math.min(y, rows * CELL - MARKER_HEIGHT)),
  };
}

export interface TileShape {
  name: string;
  /** The id of a `pattern` element in the Map_Key's `defs`, or null for a solid fill. */
  pattern: string | null;
}

export const TILE_SHAPES: Readonly<Record<TileClass, TileShape>> = {
  broken: { name: 'Broken cell', pattern: null },
  input: { name: 'Rule input', pattern: 'pat-input' },
  cannotTest: { name: "Can't test formula", pattern: 'pat-cannot-test' },
  testable: { name: 'Testable formula', pattern: 'pat-testable' },
  typed: { name: 'Typed-in value', pattern: 'pat-typed' },
};
