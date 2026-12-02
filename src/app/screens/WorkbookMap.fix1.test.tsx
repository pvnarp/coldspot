// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MapView, TileClass } from '../../rules/view/mapTiles';
import { MapKey } from '../parts/MapKey';
import { TILE_ORDER } from '../parts/tileShapes';
import { WorkbookMap } from './WorkbookMap';

// PR #94 fix round 1, items 1 and 2 (task 13.11 and 13.9). Limit: jsdom and literal props. It checks
// attributes and markup, not how a browser paints them.

afterEach(cleanup);

function brokenAt(row: number, col: number, id: number): MapView['sheets'][number]['tiles'][number] {
  return { cls: 'broken', row, col, label: `S!${id}`, ruleId: id };
}

const MAP: MapView = {
  sheets: [
    {
      name: 'S',
      hidden: false,
      summary: 's',
      mode: 'cells',
      cols: 5,
      rows: 4,
      blockRows: 1,
      blockCols: 1,
      tiles: [brokenAt(0, 0, 1), brokenAt(1, 2, 2), brokenAt(3, 4, 3), brokenAt(0, 4, 4), brokenAt(3, 0, 5)],
    },
  ],
  broken: [],
};

describe('item 1: the marker is centred on its tile and kept inside the viewBox', () => {
  it('translates the marker to the centre of the tile, clamped at the edges', () => {
    const { container } = render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    const origins = [...container.querySelectorAll('.map-broken-tile > g')].map((g) => g.getAttribute('transform'));
    // CELL 14, marker 20 by 18, viewBox 70 by 56. Centre x = col*14+7-10, y = row*14+7-9.
    expect(origins).toEqual([
      'translate(0 0)', // first column and row: -3 and -2 clamp to 0
      'translate(25 12)', // centred, no clamp
      'translate(50 38)', // last column and row: 53 and 40 clamp to 70-20 and 56-18
      'translate(50 0)', // last column, first row
      'translate(0 38)', // first column, last row
    ]);
  });
});

describe('item 2: every Map_Key class has a shape of its own, not only a colour', () => {
  function signatures(container: HTMLElement): string[] {
    const items = [...container.querySelectorAll('.map-key-item')];
    return TILE_ORDER.map((cls: TileClass, i) => {
      const swatch = items[i]?.querySelector('svg');
      const rect = swatch?.querySelector('rect.tile');
      const fill = /tile-(\w+)/.exec(rect?.getAttribute('class') ?? '')?.[1];
      const ghost = swatch?.querySelector('.ghost-icon, .ghost-marker') !== null && swatch?.querySelector('.ghost-icon, .ghost-marker') !== undefined;
      const pattern = fill === 'broken' ? null : container.querySelector(`defs pattern#pat-${fill === 'cannotTest' ? 'cannot-test' : fill}`);
      // Geometry only: tag names and drawing attributes of the pattern's children, never a class (colour).
      const marks = [...(pattern?.children ?? [])]
        .filter((c) => c.tagName !== 'rect')
        .map((c) => `${c.tagName}:${c.getAttribute('d') ?? ''}${c.getAttribute('cx') ?? ''}`)
        .join('|');
      return `${cls}:ghost=${ghost};marks=${marks}`;
    });
  }

  it('gives each class an encoding that differs from every other by more than fill', () => {
    const { container } = render(<MapKey />);
    const sigs = signatures(container).map((s) => s.slice(s.indexOf(':') + 1));
    expect(new Set(sigs).size).toBe(5);
  });

  it('draws the ghost on the Broken swatch, as on the map, and on no other swatch', () => {
    const { container } = render(<MapKey />);
    const items = [...container.querySelectorAll('.map-key-item')];
    const withGhost = items.map((li) => li.querySelector('.ghost-icon') !== null);
    expect(withGhost).toEqual([true, false, false, false, false]);
  });
});
