// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MapSheet, MapView } from '../../rules/view/mapTiles';
import { WorkbookMap } from './WorkbookMap';

// Requirement 30, criteria 2, 3, 4 and 5. Limit: jsdom and literal props; no painting is measured.

afterEach(cleanup);

const SHEET: MapSheet = {
  name: 'Tracker',
  hidden: false,
  summary: 'Tracker: 1 formula cells, 1 can be tested, 2 cells used by rules',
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

const view = (sheet: MapSheet): MapView => ({ sheets: [sheet], broken: [{ label: 'Tracker!AC20', ruleId: 3 }] });

describe('WorkbookMap headers', () => {
  it('draws column letters and row numbers from the origin, hidden from assistive technology', () => {
    const { container } = render(<WorkbookMap map={view(SHEET)} onOpen={() => undefined} />);
    const cols = container.querySelector('.map-cols');
    const rows = container.querySelector('.map-rows');
    expect([...(cols?.children ?? [])].map((c) => c.textContent)).toEqual(['AA', 'AB', 'AC']);
    expect([...(rows?.children ?? [])].map((c) => c.textContent)).toEqual(['18', '19', '20']);
    expect(cols?.getAttribute('aria-hidden')).toBe('true');
    expect(rows?.getAttribute('aria-hidden')).toBe('true');
  });

  it('keeps the svg geometry, the frame name and the broken tile button', () => {
    const { container, getByRole } = render(<WorkbookMap map={view(SHEET)} onOpen={() => undefined} />);
    expect(container.querySelector('svg.map-svg')?.getAttribute('viewBox')).toBe('0 0 42 42');
    expect(container.querySelector('.map-frame')?.getAttribute('aria-label')).toBe('Map of Tracker');
    expect(getByRole('button', { name: 'Open details for Tracker!AC20' })).toBeTruthy();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('draws no headers for a sheet without an origin, or drawn as blocks', () => {
    const bare: MapSheet = { ...SHEET };
    delete bare.originCol;
    delete bare.originRow;
    const a = render(<WorkbookMap map={view(bare)} onOpen={() => undefined} />);
    expect(a.container.querySelector('.map-cols')).toBeNull();
    cleanup();
    const b = render(<WorkbookMap map={view({ ...SHEET, mode: 'blocks' })} onOpen={() => undefined} />);
    expect(b.container.querySelector('.map-cols')).toBeNull();
  });

  it('says which range a window shows, and none otherwise', () => {
    const none = render(<WorkbookMap map={view(SHEET)} onOpen={() => undefined} />);
    expect(none.container.querySelector('.map-window-note')).toBeNull();
    cleanup();
    const win = render(
      <WorkbookMap map={view({ ...SHEET, windowed: true, shownRange: 'AA18:AC20', usedRange: 'A1:BZ300' })} onOpen={() => undefined} />,
    );
    expect(win.container.querySelector('.map-window-note')?.textContent).toBe(
      'Showing AA18:AC20 of the used range A1:BZ300, around the cells the rules use.',
    );
  });
});
