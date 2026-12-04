// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CoverRule } from '../../rules/view/coverRules';
import type { MapSheet } from '../../rules/view/mapTiles';
import { MapKey } from '../parts/MapKey';
import { WorkbookMap } from './WorkbookMap';

// PR #94 fix round 1, items 1 and 2, as drawn by Requirement 32 (item 4). The ghost is the grid cell
// itself, so it is centred by the grid and carries no svg offset; the legend has a flat box for each
// entry, told apart by fill and outline, not by a pattern. Limit: jsdom and literal props. It checks
// markup, not how a browser paints it; e2e-guided/overviewCard.spec.ts measures the glow centre.

afterEach(cleanup);

const SHEET: MapSheet = {
  name: 'S',
  hidden: false,
  summary: 's',
  mode: 'cells',
  originCol: 1,
  originRow: 1,
  cols: 5,
  rows: 4,
  blockRows: 1,
  blockCols: 1,
  tiles: [
    { cls: 'broken', row: 0, col: 0, label: 'S!A1', ruleId: 1, address: 'A1' },
    { cls: 'broken', row: 3, col: 4, label: 'S!E4', ruleId: 2, address: 'E4' },
  ],
};
const rule = (id: number, at: string): CoverRule => ({ id, number: id, status: 'broken', watches: [{ sheet: 'S', address: at }], moves: [], notes: [] });

describe('item 1: the ghost is centred in its own cell', () => {
  it('is the cell, with the ghost svg as its only child and no transform, offset or style', () => {
    const { container } = render(
      <WorkbookMap sheet={SHEET} rules={[rule(1, 'A1'), rule(2, 'E4')]} active={null} allClear={false} onOpen={() => undefined} />,
    );
    const ghosts = [...container.querySelectorAll('.map i.gh')];
    expect(ghosts).toHaveLength(2);
    for (const ghost of ghosts) {
      expect(ghost.children).toHaveLength(1);
      expect(ghost.firstElementChild?.tagName.toLowerCase()).toBe('svg');
      expect(ghost.hasAttribute('style')).toBe(false);
      expect(ghost.querySelector('[transform]')).toBeNull();
    }
  });
});

describe('item 2: every legend entry is a flat box of its own', () => {
  it('gives each entry its own k class and no two entries share one', () => {
    const { container } = render(<MapKey />);
    const classes = [...container.querySelectorAll('b')].map((b) => b.className);
    expect(new Set(classes).size).toBe(5);
    expect(container.querySelector('pattern, svg')).toBeNull();
  });

  // Task 23.10. Flat fills are the owner's order, so the legend swatches carry no pattern. Typed and
  // formula cells must still not be told apart by colour alone: each cell holds its kind as text.
  it('names the kind of every map cell as text, with the address, and the legend names the kinds in words', () => {
    const sheet: MapSheet = {
      ...SHEET,
      tiles: [
        { cls: 'broken', row: 0, col: 0, label: 'S!A1', ruleId: 1, address: 'A1' },
        { cls: 'typed', row: 1, col: 1, address: 'B2' },
        { cls: 'testable', row: 1, col: 2, address: 'C2' },
        { cls: 'cannotTest', row: 2, col: 1, address: 'B3' },
        { cls: 'input', row: 2, col: 2, address: 'C3' },
        { cls: 'typed', row: 3, col: 4, address: 'E4' },
      ],
    };
    const covering: CoverRule = { ...rule(1, 'A1'), moves: [{ sheet: 'S', address: 'C3' }, { sheet: 'S', address: 'E4' }] };
    const { container } = render(
      <>
        <WorkbookMap sheet={sheet} rules={[covering]} active={null} allClear={false} onOpen={() => undefined} />
        <MapKey />
      </>,
    );
    const titles = [...container.querySelectorAll('.map i[title]')].map((i) => i.getAttribute('title'));
    expect(titles).toEqual([
      'B2, typed input',
      'C2, formula',
      "B3, formula that can't be tested",
      'C3, typed input, a rule moves it',
      'E4, typed input, a rule moves it',
    ]);
    // The ghost is told apart by its own label, and a typed cell and a formula cell differ in text.
    expect(container.querySelector('.map i.gh')?.getAttribute('aria-label')).toContain('A1');
    expect(titles[0]).not.toBe(titles[1]);
    const legend = [...container.querySelectorAll('.maplegend li')].map((li) => li.textContent);
    expect(legend).toEqual(['Typed input', 'Formula', 'A rule moves it', 'A rule watches it', 'Broke a rule']);
  });
});
