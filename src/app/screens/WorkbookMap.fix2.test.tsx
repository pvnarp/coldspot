// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapView } from '../../rules/view/mapTiles';
import { HIT_SIZE, nearestBrokenTile } from '../parts/tileShapes';
import { WorkbookMap } from './WorkbookMap';

// PR #99 review 2, P2: two Broken tiles close together. The hit regions are drawn in one layer before
// every tile, so no hit region covers another tile's ghost, and a press where hit regions overlap goes
// to the nearest ghost. Limit: jsdom checks the markup order and the handlers; e2e/ghost-overlap.spec.ts
// checks the taps in Chromium.

afterEach(cleanup);

function brokenAt(row: number, col: number, id: number): MapView['sheets'][number]['tiles'][number] {
  return { cls: 'broken', row, col, label: `S!${id}`, ruleId: id };
}

// 3 columns by 4 rows: the map is 42 by 56, so both hit regions clamp to 0,0.
const MAP: MapView = {
  sheets: [
    {
      name: 'S',
      hidden: false,
      summary: 's',
      mode: 'cells',
      cols: 3,
      rows: 4,
      blockRows: 1,
      blockCols: 1,
      tiles: [brokenAt(0, 0, 1), { cls: 'typed', row: 1, col: 1 }, brokenAt(0, 2, 2)],
    },
  ],
  broken: [],
};

describe('the hit layer of close Broken tiles', () => {
  it('draws every hit region before every tile, outside the tile groups', () => {
    const { container } = render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    const svg = container.querySelector('svg.map-svg');
    const children = [...(svg?.children ?? [])];
    expect(children[0]?.getAttribute('class')).toBe('map-hits');
    expect(children[0]?.querySelectorAll('rect.map-hit')).toHaveLength(2);
    expect(container.querySelectorAll('.map-broken-tile .map-hit')).toHaveLength(0);
    expect(children[0]?.getAttribute('aria-hidden')).toBe('true');
    for (const rect of children[0]?.querySelectorAll('rect.map-hit') ?? []) {
      expect(rect.getAttribute('width')).toBe(String(HIT_SIZE));
      expect(rect.getAttribute('tabindex')).toBeNull();
    }
  });

  it('keeps one focusable group per Broken tile, opened by Enter and Space and by a click', () => {
    const onOpen = vi.fn();
    const { container } = render(<WorkbookMap map={MAP} onOpen={onOpen} />);
    const groups = [...container.querySelectorAll('.map-broken-tile')];
    expect(groups.map((g) => g.getAttribute('tabindex'))).toEqual(['0', '0']);
    fireEvent.keyDown(groups[0] as Element, { key: 'Enter' });
    fireEvent.keyDown(groups[1] as Element, { key: ' ' });
    fireEvent.click(groups[1]?.querySelector('rect.tile') as Element);
    expect(onOpen.mock.calls).toEqual([[1], [2], [2]]);
  });

  it('sends a press on a hit region to its own tile where jsdom has no screen matrix', () => {
    const onOpen = vi.fn();
    const { container } = render(<WorkbookMap map={MAP} onOpen={onOpen} />);
    const hits = [...container.querySelectorAll('rect.map-hit')];
    fireEvent.click(hits[0] as Element);
    fireEvent.click(hits[1] as Element);
    expect(onOpen.mock.calls).toEqual([[1], [2]]);
  });
});

describe('nearestBrokenTile', () => {
  const tiles = [
    { row: 0, col: 0 },
    { row: 0, col: 2 },
  ];

  it('picks the tile whose ghost centre is nearest among the hit regions that hold the point', () => {
    // Ghost of A1 at 0..20 (centre 10, 9); ghost of C1 clamped to 22..42 (centre 32, 9).
    expect(nearestBrokenTile({ x: 10, y: 9 }, tiles, 3, 4)).toBe(0);
    expect(nearestBrokenTile({ x: 32, y: 9 }, tiles, 3, 4)).toBe(1);
    expect(nearestBrokenTile({ x: 20, y: 30 }, tiles, 3, 4)).toBe(0);
    expect(nearestBrokenTile({ x: 22, y: 30 }, tiles, 3, 4)).toBe(1);
  });

  it('gives a tie to the earlier tile', () => {
    expect(nearestBrokenTile({ x: 21, y: 9 }, tiles, 3, 4)).toBe(0);
  });

  it('returns null outside every hit region', () => {
    expect(nearestBrokenTile({ x: 10, y: 50 }, tiles, 3, 4)).toBeNull();
    expect(nearestBrokenTile({ x: 10, y: 9 }, [], 3, 4)).toBeNull();
  });

  it('does not give a far tile the press when only its own region holds the point', () => {
    // 10 by 10 sheet: A1's region is 0..44, J10's is 96..140.
    expect(nearestBrokenTile({ x: 120, y: 120 }, [{ row: 0, col: 0 }, { row: 9, col: 9 }], 10, 10)).toBe(1);
  });
});
