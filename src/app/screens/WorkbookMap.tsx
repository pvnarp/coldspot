// The Workbook_Map (spec 3, Requirement 10, criteria 6 to 13; design, "Step 3" and "Workbook map
// model"). One scroll frame for each sheet, one inline svg with a `viewBox` and a `rect` for each
// tile placed by `x`, `y`, `width` and `height` attributes, which are not a `style` attribute. A
// Broken tile is a button that opens the Finding_Detail; the other tiles are hidden from assistive
// technology, and the text summary and the "Broken:" list carry the same facts as words.

import type { KeyboardEvent } from 'react';
import type { MapSheet, MapTileView, MapView } from '../../rules/view/mapTiles';
import type { RuleId } from '../../rules/types';
import { GhostMarker } from '../parts/GhostMarker';
import { CELL, HIT_SIZE, hitOrigin, markerOrigin } from '../parts/tileShapes';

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
  const hit = hitOrigin(tile.row, tile.col, cols, rows);
  return (
    <g
      className="map-broken-tile"
      role="button"
      tabIndex={0}
      aria-label={`Open details for ${tile.label ?? ''}`}
      onClick={open}
      onKeyDown={onKeyDown}
    >
      <rect className="map-hit" x={hit.x} y={hit.y} width={HIT_SIZE} height={HIT_SIZE} aria-hidden="true" />
      <rect className={`tile tile-${tile.cls}`} x={x} y={y} width={CELL} height={CELL} />
      <g transform={`translate(${marker.x} ${marker.y})`}>
        <GhostMarker name="Broken cell" size="tile" />
      </g>
    </g>
  );
}

function SheetMap({ sheet, onOpen }: { sheet: MapSheet; onOpen(id: RuleId): void }): React.JSX.Element {
  const width = sheet.cols * CELL;
  const height = sheet.rows * CELL;
  const brokenBlocks = sheet.mode === 'blocks' ? sheet.tiles.filter((t) => t.cls === 'broken') : [];
  return (
    <section className="map-sheet">
      <h3 className="map-sheet-name" data-workbook>{sheet.hidden ? `${sheet.name} (hidden)` : sheet.name}</h3>
      <p className="map-summary" data-workbook>{sheet.summary}</p>
      <div className="map-frame" role="group" tabIndex={0} aria-label={`Map of ${sheet.name}`}>
        <svg className="map-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
          {sheet.tiles.map((tile) =>
            tile.cls === 'broken' ? (
              <BrokenTile key={`${tile.row},${tile.col}`} tile={tile} cols={sheet.cols} rows={sheet.rows} onOpen={onOpen} />
            ) : (
              <Tile key={`${tile.row},${tile.col}`} tile={tile} />
            ),
          )}
        </svg>
      </div>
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
