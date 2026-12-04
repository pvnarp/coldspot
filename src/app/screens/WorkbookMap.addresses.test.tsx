// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CoverRule } from '../../rules/view/coverRules';
import type { MapSheet } from '../../rules/view/mapTiles';
import { WorkbookMap } from './WorkbookMap';

// Requirement 30, criteria 2 to 5, as drawn by Requirement 32 (item 3). Limit: jsdom and literal props;
// no painting is measured.

afterEach(cleanup);

const SHEET: MapSheet = {
  name: 'Tracker',
  hidden: false,
  summary: 'x',
  mode: 'cells',
  originCol: 27,
  originRow: 18,
  usedRange: 'AA18:AC20',
  shownRange: 'AA18:AC20',
  windowed: false,
  cols: 3,
  rows: 3,
  blockRows: 1,
  blockCols: 1,
  tiles: [
    { cls: 'input', row: 0, col: 0, sheet: 'Tracker', address: 'AA18' },
    { cls: 'broken', row: 2, col: 2, sheet: 'Tracker', address: 'AC20', label: 'Tracker!AC20', ruleId: 3 },
  ],
};

const RULE: CoverRule = {
  id: 3,
  number: 1,
  status: 'broken',
  watches: [{ sheet: 'Tracker', address: 'AC20' }],
  moves: [{ sheet: 'Tracker', address: 'AA18' }],
  notes: [],
};

const show = (sheet: MapSheet): ReturnType<typeof render> =>
  render(<WorkbookMap sheet={sheet} rules={[RULE]} active={null} allClear={false} onOpen={() => undefined} />);

describe('WorkbookMap headers', () => {
  it('draws column letters and row numbers from the origin, hidden from assistive technology', () => {
    const { container } = show(SHEET);
    const head = container.querySelector('.map .mr');
    expect([...(head?.querySelectorAll('.h') ?? [])].map((c) => c.textContent)).toEqual(['AA', 'AB', 'AC']);
    expect([...container.querySelectorAll('.map .rn')].map((c) => c.textContent).filter((t) => t !== '')).toEqual(['18', '19', '20']);
    expect(head?.getAttribute('aria-hidden')).toBe('true');
    expect([...container.querySelectorAll('.map .mr')].slice(1).every((r) => r.querySelector('.rn')?.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('keeps the frame name and the broken cell button, with no style attribute', () => {
    const { container, getByRole } = show(SHEET);
    expect(container.querySelector('.map')?.getAttribute('aria-label')).toBe('Map of Tracker');
    expect(getByRole('button', { name: 'Open details for Tracker!AC20, which broke a rule' })).toBeTruthy();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('draws no headers for a sheet without an origin, or drawn as blocks', () => {
    const bare: MapSheet = { ...SHEET };
    delete bare.originCol;
    delete bare.originRow;
    const a = show(bare);
    expect(a.container.querySelector('.map .h')).toBeNull();
    cleanup();
    const b = show({ ...SHEET, mode: 'blocks' });
    expect(b.container.querySelector('.map .h')).toBeNull();
  });

  it('says which range the crop shows, and none when it shows the used range', () => {
    const none = show(SHEET);
    expect(none.container.querySelector('.map-note')).toBeNull();
    cleanup();
    const win = show({ ...SHEET, usedRange: 'A1:BZ300' });
    expect(win.container.querySelector('.map-note')?.textContent).toBe(
      'Showing AA18:AC20 of the used range A1:BZ300, around the cells the rules use.',
    );
  });
});
