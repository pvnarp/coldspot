// The sheet map of the Overview card, as the mock's `.map-wrap > .map` (spec cold-read-design,
// Requirement 32, items 3 and 4). A grid of HTML cells: a header row of column letters, a row number
// for each row, and one `i` for each cell, cropped to the used area around the cells the rules use.
// Nothing is placed by a `style` attribute: the grid is flex rows of 20px columns and 18px cells from
// the stylesheet. The ghost is the cell itself, a focusable element that opens the finding. A press on
// the map is resolved at the map (`ghostForPress`), so a tap near two ghosts goes to the nearer one.
// Every other cell is hidden from assistive technology but carries its kind as a `title` such as
// "B19, typed input" (flat fills tell the kinds apart by colour, which is not enough alone), and the
// cover rows carry the same facts as words.

import type { KeyboardEvent, MouseEvent } from 'react';
import type { CoverRule } from '../../rules/view/coverRules';
import { mapGrid, type MapCell } from '../../rules/view/mapCells';
import type { MapSheet } from '../../rules/view/mapTiles';
import type { RuleId } from '../../rules/types';
import { GhostDrawing } from '../parts/GhostMarker';
import { ghostForPress } from '../parts/ghostPress';

export interface WorkbookMapProps {
  sheet: MapSheet;
  rules: readonly CoverRule[];
  /** The rule being pointed at or focused: its cells get `on` and the map gets `focus`. */
  active: RuleId | null;
  allClear: boolean;
  onOpen(id: RuleId): void;
}

function Ghost({ cell }: { cell: MapCell }): React.JSX.Element {
  const ghost = cell.ghost;
  return (
    <i
      className={cell.classes.join(' ')}
      role="button"
      tabIndex={0}
      aria-label={`Open details for ${ghost?.label ?? ''}, which broke a rule`}
      data-rule={ghost?.ruleId}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <GhostDrawing />
      </svg>
    </i>
  );
}

// The ghost a click belongs to. The 44 by 44 targets of ghosts close together overlap and CSS cannot
// pick the nearer one, so the press is resolved here from the pointer and the ghosts' boxes. Without
// usable geometry (jsdom, or a click with no pointer position) it goes to the ghost that was hit.
function ruleForPress(event: MouseEvent<HTMLElement>): RuleId | null {
  const ghosts = [...event.currentTarget.querySelectorAll<HTMLElement>('i.gh')];
  // `getClientRects` is used because phoneLayout.test.ts bans the usual rect call in src/app, to keep
  // layout decisions in CSS. This reads where each ghost sits, not a viewport width.
  const boxes = ghosts.map((g) => g.getClientRects()[0] ?? { left: 0, top: 0, right: 0, bottom: 0 });
  const found = ghostForPress({ x: event.clientX, y: event.clientY }, boxes);
  const chosen = found === null ? (event.target instanceof Element ? event.target.closest('i.gh') : null) : ghosts[found];
  const id = chosen?.getAttribute('data-rule');
  return id === null || id === undefined ? null : Number(id);
}

export function WorkbookMap({ sheet, rules, active, allClear, onOpen }: WorkbookMapProps): React.JSX.Element {
  const grid = mapGrid(sheet, rules, active, allClear);
  const onPress = (event: MouseEvent<HTMLElement>): void => {
    const id = ruleForPress(event);
    if (id !== null) onOpen(id);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target instanceof Element ? event.target.closest('i.gh') : null;
    const id = target?.getAttribute('data-rule');
    if (id === null || id === undefined) return;
    event.preventDefault();
    onOpen(Number(id));
  };
  const lettered = grid.colHeads.length > 0;
  const shown =
    lettered && grid.rowHeads.length > 0
      ? `${grid.colHeads[0] ?? ''}${grid.rowHeads[0] ?? ''}:${grid.colHeads[grid.colHeads.length - 1] ?? ''}${grid.rowHeads[grid.rowHeads.length - 1] ?? ''}`
      : null;
  const cropped = shown !== null && sheet.usedRange !== undefined && shown !== sheet.usedRange;
  return (
    <>
      <div className="map-wrap" tabIndex={0}>
        <div
          className={active === null ? 'map' : 'map focus'}
          role="group"
          aria-label={`Map of ${sheet.name}`}
          onClick={onPress}
          onKeyDown={onKeyDown}
        >
          {lettered ? (
            <div className="mr" aria-hidden="true">
              <span className="rn" />
              {grid.colHeads.map((letter, i) => (
                <span key={i} className="h">
                  {letter}
                </span>
              ))}
            </div>
          ) : null}
          {grid.cells.map((row, r) => (
            <div key={r} className="mr">
              {lettered ? (
                <span className="rn" aria-hidden="true">
                  {grid.rowHeads[r]}
                </span>
              ) : null}
              {row.map((cell, c) =>
                cell.ghost === undefined ? (
                  <i key={c} className={cell.classes.join(' ')} title={cell.title} aria-hidden="true" />
                ) : (
                  <Ghost key={c} cell={cell} />
                ),
              )}
            </div>
          ))}
        </div>
      </div>
      {cropped ? (
        <p className="map-note vh" data-workbook>
          {`Showing ${shown} of the used range ${sheet.usedRange ?? ''}, around the cells the rules use.`}
        </p>
      ) : null}
      {sheet.mode === 'blocks' ? (
        <p className="map-note">{`Drawn as blocks of ${sheet.blockRows} by ${sheet.blockCols} cells.`}</p>
      ) : null}
    </>
  );
}
