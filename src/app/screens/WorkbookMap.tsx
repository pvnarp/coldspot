// The Workbook_Map (spec 3, Requirement 10, criteria 6 to 13; design, "Step 3" and "Workbook map
// model"). One scroll frame for each sheet, one inline svg with a `viewBox` and a `rect` for each
// tile placed by `x`, `y`, `width` and `height` attributes, which are not a `style` attribute. A
// Broken tile is a button that opens the Finding_Detail; the other tiles are hidden from assistive
// technology, and the text summary and the "Broken:" list carry the same facts as words.

import type { KeyboardEvent, MouseEvent } from 'react';
import { formatColumn } from '../../model/address';
import type { MapSheet, MapTileView, MapView } from '../../rules/view/mapTiles';
import type { RuleId } from '../../rules/types';
import { GhostMarker } from '../parts/GhostMarker';
import { CELL, HIT_SIZE, hitOrigin, markerOrigin, nearestBrokenTile } from '../parts/tileShapes';

export interface WorkbookMapProps {
  map: MapView;
  onOpen(id: RuleId): void;
}

function Tile({ tile }: { tile: MapTileView }): React.JSX.Element {
  return (
    <rect
      className={`tile tile-${tile.cls}`}
      x={tile.col * CELL}
      y={tile.row * CELL}
      width={CELL}
      height={CELL}
      aria-hidden="true"
    />
  );
}

function BrokenTile({
  tile,
  cols,
  rows,
  onOpen,
}: {
  tile: MapTileView;
  cols: number;
  rows: number;
  onOpen(id: RuleId): void;
}): React.JSX.Element {
  const id = tile.ruleId;
  const open = (): void => {
    if (id !== undefined) onOpen(id);
  };
  const onKeyDown = (event: KeyboardEvent<SVGGElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  };
  const x = tile.col * CELL;
  const y = tile.row * CELL;
  const marker = markerOrigin(tile.row, tile.col, cols, rows);
  return (
    <g
      className="map-broken-tile"
      role="button"
      tabIndex={0}
      aria-label={`Open details for ${tile.label ?? ''}`}
      onClick={open}
      onKeyDown={onKeyDown}
    >
      <rect className={`tile tile-${tile.cls}`} x={x} y={y} width={CELL} height={CELL} />
      <g transform={`translate(${marker.x} ${marker.y})`}>
        <GhostMarker name="Broken cell" size="tile" />
      </g>
    </g>
  );
}

/**
 * The hit regions of every Broken tile in one layer, drawn before every tile, so no hit region
 * covers another tile's ghost (PR #99 review 2). Where hit regions overlap, a press goes to the
 * nearest ghost (`nearestBrokenTile`). The regions are pointer targets only: keyboard focus and Enter
 * or Space stay on each tile's own group.
 */
function HitLayer({
  tiles,
  cols,
  rows,
  onOpen,
}: {
  tiles: readonly MapTileView[];
  cols: number;
  rows: number;
  onOpen(id: RuleId): void;
}): React.JSX.Element {
  const press = (event: MouseEvent<SVGRectElement>, own: number): void => {
    const svg = event.currentTarget.ownerSVGElement;
    // jsdom has no getScreenCTM; there the press stays with the region's own tile.
    const ctm = svg !== null && 'getScreenCTM' in svg && typeof DOMPoint === 'function' ? svg.getScreenCTM() : null;
    let index = own;
    if (ctm !== null) {
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
      index = nearestBrokenTile({ x: point.x, y: point.y }, tiles, cols, rows) ?? own;
    }
    const id = tiles[index]?.ruleId;
    if (id !== undefined) onOpen(id);
  };
  return (
    <g className="map-hits" aria-hidden="true">
      {tiles.map((tile, i) => {
        const hit = hitOrigin(tile.row, tile.col, cols, rows);
        return (
          <rect
            key={`${tile.row},${tile.col}`}
            className="map-hit" x={hit.x} y={hit.y} width={HIT_SIZE} height={HIT_SIZE}
            onClick={(event) => press(event, i)}
          />
        );
      })}
    </g>
  );
}

function headersFor(sheet: MapSheet): { cols: React.JSX.Element; rows: React.JSX.Element } | null {
  if (sheet.mode !== 'cells' || sheet.originCol === undefined || sheet.originRow === undefined) return null;
  if (sheet.cols === 0 || sheet.rows === 0) return null;
  const originCol = sheet.originCol;
  const originRow = sheet.originRow;
  return {
    cols: (
      <div className="map-cols" aria-hidden="true">
        {Array.from({ length: sheet.cols }, (_, i) => (
          <span key={i}>{formatColumn(originCol + i)}</span>
        ))}
      </div>
    ),
    rows: (
      <div className="map-rows" aria-hidden="true">
        {Array.from({ length: sheet.rows }, (_, i) => (
          <span key={i}>{originRow + i}</span>
        ))}
      </div>
    ),
  };
}

function SheetMap({ sheet, onOpen }: { sheet: MapSheet; onOpen(id: RuleId): void }): React.JSX.Element {
  const width = sheet.cols * CELL;
  const height = sheet.rows * CELL;
  const brokenBlocks = sheet.mode === 'blocks' ? sheet.tiles.filter((t) => t.cls === 'broken') : [];
  const brokenTiles = sheet.tiles.filter((t) => t.cls === 'broken');
  const headers = headersFor(sheet);
  const svg = (
    <svg className="map-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
      <HitLayer tiles={brokenTiles} cols={sheet.cols} rows={sheet.rows} onOpen={onOpen} />
      {sheet.tiles.map((tile) =>
        tile.cls === 'broken' ? (
          <BrokenTile key={`${tile.row},${tile.col}`} tile={tile} cols={sheet.cols} rows={sheet.rows} onOpen={onOpen} />
        ) : (
          <Tile key={`${tile.row},${tile.col}`} tile={tile} />
        ),
      )}
    </svg>
  );
  return (
    <section className="map-sheet">
      <h3 className="map-sheet-name" data-workbook>{sheet.hidden ? `${sheet.name} (hidden)` : sheet.name}</h3>
      <p className="map-summary" data-workbook>{sheet.summary}</p>
      <div className="map-frame" role="group" tabIndex={0} aria-label={`Map of ${sheet.name}`}>
        {headers === null ? (
          svg
        ) : (
          <div className="map-addr">
            <span className="map-corner" aria-hidden="true" />
            {headers.cols}
            {headers.rows}
            {svg}
          </div>
        )}
      </div>
      {sheet.windowed === true && sheet.shownRange !== undefined && sheet.usedRange !== undefined ? (
        <p className="map-window-note" data-workbook>
          {`Showing ${sheet.shownRange} of the used range ${sheet.usedRange}, around the cells the rules use.`}
        </p>
      ) : null}
      {sheet.mode === 'blocks' ? (
        <p className="map-blocks-note">
          {`Drawn as blocks of ${sheet.blockRows} by ${sheet.blockCols} cells.`}
        </p>
      ) : null}
      {brokenBlocks.map((tile) => (
        <p key={`${tile.row},${tile.col}`} className="map-broken-block" data-workbook>
          {`Broken block: ${tile.range ?? ''}`}
        </p>
      ))}
    </section>
  );
}

export function WorkbookMap({ map, onOpen }: WorkbookMapProps): React.JSX.Element {
  return (
    <div className="workbook-map">
      {map.sheets.map((sheet, index) => (
        <SheetMap key={`${index}:${sheet.name}`} sheet={sheet} onOpen={onOpen} />
      ))}
      {map.broken.length === 0 ? null : (
        <ul className="map-broken-list">
          {map.broken.map((b) => (
            <li key={`${b.ruleId}:${b.label}`} data-workbook>{`Broken: ${b.label}`}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
