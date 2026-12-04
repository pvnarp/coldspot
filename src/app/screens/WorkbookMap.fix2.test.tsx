// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CoverRule } from '../../rules/view/coverRules';
import type { MapSheet } from '../../rules/view/mapTiles';
import { nearestBrokenTile } from '../parts/tileShapes';
import { WorkbookMap } from './WorkbookMap';

// PR #99 review 2, P2: two Broken tiles close together. Requirement 32 (item 4) replaced the svg hit
// layer with the ghost cell itself. Each ghost has a 44 by 44 press target drawn by CSS
// (`.map i.gh::after`, pinned in phoneLayout.test.ts), and the targets of adjacent ghosts overlap, so
// CSS alone does not send a press to the nearer one. WorkbookMap resolves the press from the pointer
// and the ghost boxes with `ghostForPress` (task 23.7). `nearestBrokenTile` belongs to the old svg hit
// layer and WorkbookMap no longer calls it; its tests stay as they were.
// Limit: jsdom has no layout, so the box cases give each ghost a fixed `getClientRects`;
// e2e/ghost-overlap.spec.ts checks taps on adjacent ghosts in Chromium.

afterEach(cleanup);

// 3 columns by 4 rows at A1:C4, with a ghost at A1 and one at C1.
const SHEET: MapSheet = {
  name: 'S',
  hidden: false,
  summary: 's',
  mode: 'cells',
  originCol: 1,
  originRow: 1,
  cols: 3,
  rows: 4,
  blockRows: 1,
  blockCols: 1,
  tiles: [
    { cls: 'broken', row: 0, col: 0, label: 'S!A1', ruleId: 1, address: 'A1' },
    { cls: 'typed', row: 1, col: 1, address: 'B2' },
    { cls: 'broken', row: 0, col: 2, label: 'S!C1', ruleId: 2, address: 'C1' },
  ],
};

const rule = (id: number, at: string): CoverRule => ({ id, number: id, status: 'broken', watches: [{ sheet: 'S', address: at }], moves: [], notes: [] });
const RULES = [rule(1, 'A1'), rule(2, 'C1')];

describe('close ghost cells', () => {
  it('keeps one focusable button per ghost, opened by Enter and Space and by a click', () => {
    const onOpen = vi.fn();
    const { container } = render(<WorkbookMap sheet={SHEET} rules={RULES} active={null} allClear={false} onOpen={onOpen} />);
    const ghosts = [...container.querySelectorAll('.map i.gh')];
    expect(ghosts.map((g) => g.getAttribute('tabindex'))).toEqual(['0', '0']);
    fireEvent.keyDown(ghosts[0] as Element, { key: 'Enter' });
    fireEvent.keyDown(ghosts[1] as Element, { key: ' ' });
    fireEvent.click(ghosts[1] as Element);
    expect(onOpen.mock.calls).toEqual([[1], [2], [2]]);
  });

  it('gives a click in the overlap of two adjacent ghosts to the nearer one, by the pointer', () => {
    const onOpen = vi.fn();
    const { container } = render(<WorkbookMap sheet={SHEET} rules={RULES} active={null} allClear={false} onOpen={onOpen} />);
    const ghosts = [...container.querySelectorAll('.map i.gh')] as HTMLElement[];
    // A1 at x 0..20, C1 at x 23..43 (the same boxes as ghostPress.test.ts), both 18 high.
    const boxes = [
      { left: 0, top: 0, right: 20, bottom: 18 },
      { left: 23, top: 0, right: 43, bottom: 18 },
    ];
    ghosts.forEach((g, i) => {
      const b = boxes[i] ?? boxes[0]!;
      g.getClientRects = (): DOMRectList => [{ ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top, toJSON: () => ({}) }] as unknown as DOMRectList;
    });
    // On A1's right half, which the second ghost's target also covers; then in the gap; then on the second ghost.
    fireEvent.click(ghosts[1] as Element, { clientX: 15, clientY: 9 });
    fireEvent.click(ghosts[1] as Element, { clientX: 20.5, clientY: 9 });
    fireEvent.click(ghosts[0] as Element, { clientX: 26, clientY: 9 });
    fireEvent.click(ghosts[0] as Element, { clientX: 22.5, clientY: 9 });
    expect(onOpen.mock.calls).toEqual([[1], [1], [2], [2]]);
  });

  it('draws no hit layer: no svg rect, no hit region', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={RULES} active={null} allClear={false} onOpen={() => undefined} />);
    expect(container.querySelector('rect')).toBeNull();
    expect(container.querySelector('.map-hit, .map-hits')).toBeNull();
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
