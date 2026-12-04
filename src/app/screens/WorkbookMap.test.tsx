// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CoverRule } from '../../rules/view/coverRules';
import type { MapSheet } from '../../rules/view/mapTiles';
import { MapKey } from '../parts/MapKey';
import { WorkbookMap } from './WorkbookMap';

// Requirement 32, items 3, 4 and 6 (replaces the svg map tests of task 13.9). Limit: jsdom and literal
// props. It checks the markup and the class words, not how a browser paints them or reads them aloud.

afterEach(cleanup);

/** A 6 by 8 sheet at B5:G12. The rule moves D7 and D8, watches F9; F9 broke. */
const SHEET: MapSheet = {
  name: 'Tracker',
  hidden: false,
  summary: 'x',
  mode: 'cells',
  originCol: 2,
  originRow: 5,
  usedRange: 'B5:G12',
  cols: 6,
  rows: 8,
  blockRows: 1,
  blockCols: 1,
  tiles: [
    { cls: 'input', row: 2, col: 2, sheet: 'Tracker', address: 'D7' },
    { cls: 'input', row: 3, col: 2, sheet: 'Tracker', address: 'D8' },
    { cls: 'broken', row: 4, col: 4, sheet: 'Tracker', address: 'F9', label: 'Tracker!F9', ruleId: 7 },
    { cls: 'testable', row: 0, col: 0, sheet: 'Tracker', address: 'B5' },
    { cls: 'typed', row: 0, col: 1, sheet: 'Tracker', address: 'C5' },
    { cls: 'cannotTest', row: 1, col: 0, sheet: 'Tracker', address: 'B6' },
  ],
};

const RULE: CoverRule = {
  id: 7,
  number: 1,
  status: 'broken',
  watches: [{ sheet: 'Tracker', address: 'F9' }],
  moves: [
    { sheet: 'Tracker', address: 'D7' },
    { sheet: 'Tracker', address: 'D8' },
  ],
  notes: [],
};

const noop = (): undefined => undefined;

function cells(container: HTMLElement): { classes: string; row: number; col: number }[] {
  return [...container.querySelectorAll('.map .mr')]
    .slice(1)
    .flatMap((row, r) => [...row.querySelectorAll('i')].map((c, col) => ({ classes: c.className, row: r, col })));
}

describe('WorkbookMap (Requirement 32, items 3 and 4)', () => {
  it('draws column letters and row numbers of the crop, hidden from assistive technology', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={noop} />);
    const heads = container.querySelectorAll('.map .mr')[0];
    expect(heads?.getAttribute('aria-hidden')).toBe('true');
    // Anchors D7 to F9 with 4 rows and 2 columns of margin, inside B5:G12: columns B to G, rows 5 to 12.
    expect([...(heads?.querySelectorAll('.h') ?? [])].map((h) => h.textContent)).toEqual(['B', 'C', 'D', 'E', 'F', 'G']);
    const rows = [...container.querySelectorAll('.map .rn')].filter((r) => r.textContent !== '').map((r) => r.textContent);
    expect(rows).toEqual(['5', '6', '7', '8', '9', '10', '11', '12']);
    expect([...container.querySelectorAll('.map .rn')].every((r) => r.getAttribute('aria-hidden') === 'true' || r.parentElement?.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('is a labelled group with no style attribute, no svg map and no pattern (7)', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={noop} />);
    const group = container.querySelector('.map');
    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.getAttribute('aria-label')).toBe('Map of Tracker');
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
    expect(container.querySelector('pattern')).toBeNull();
    expect(container.querySelector('svg.map-svg')).toBeNull();
    expect(container.querySelector('.map-wrap')?.getAttribute('tabindex')).toBe('0');
  });

  it('gives each cell the mock classes: typed t, formula f, cannot test ct, moved mv, watched w, ghost gh', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={noop} />);
    const at = (row: number, col: number): string => cells(container).find((c) => c.row === row && c.col === col)?.classes ?? '';
    expect(at(0, 0)).toBe('f'); // B5 formula
    expect(at(0, 1)).toBe('t'); // C5 typed
    expect(at(1, 0)).toBe('ct'); // B6 cannot test
    expect(at(2, 2)).toBe('t mv'); // D7 moved input, typed fill
    expect(at(3, 2)).toBe('t mv');
    expect(at(4, 4)).toBe('gh'); // F9 the ghost
    expect(at(7, 5)).toBe(''); // G12 nothing there
  });

  it('adds w to a watched cell that did not break, and ok to it on the All clear card', () => {
    const holds: CoverRule = { ...RULE, status: 'holds' };
    const sheet: MapSheet = { ...SHEET, tiles: SHEET.tiles.map((t) => (t.cls === 'broken' ? { cls: 'testable', row: t.row, col: t.col, address: 'F9' } : t)) };
    const plain = render(<WorkbookMap sheet={sheet} rules={[holds]} active={null} allClear={false} onOpen={noop} />);
    expect(cells(plain.container).find((c) => c.row === 4 && c.col === 4)?.classes).toBe('f w');
    cleanup();
    const clear = render(<WorkbookMap sheet={sheet} rules={[holds]} active={null} allClear onOpen={noop} />);
    expect(cells(clear.container).find((c) => c.row === 4 && c.col === 4)?.classes).toBe('f w ok');
  });

  it('marks the pointed at rule: focus on the map and on on its cells (6)', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={7} allClear={false} onOpen={noop} />);
    expect(container.querySelector('.map')?.className).toBe('map focus');
    const on = cells(container).filter((c) => c.classes.split(' ').includes('on'));
    expect(on.map((c) => `${c.row},${c.col}`)).toEqual(['2,2', '3,2', '4,4']);
    cleanup();
    const idle = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={noop} />);
    expect(idle.container.querySelector('.map')?.className).toBe('map');
    expect(idle.container.querySelectorAll('.on')).toHaveLength(0);
  });

  it('gives the ghost a button role, a name that says it broke a rule, and the ghost svg (7)', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={noop} />);
    const button = screen.getByRole('button', { name: 'Open details for Tracker!F9, which broke a rule' });
    expect(button.tagName).toBe('I');
    expect(button.getAttribute('tabindex')).toBe('0');
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(1);
  });

  it('opens the detail of the rule on click, Enter and Space, and on no other key', () => {
    const onOpen = vi.fn();
    render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={onOpen} />);
    const button = screen.getByRole('button', { name: /^Open details for Tracker!F9/ });
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyDown(button, { key: 'a' });
    expect(onOpen.mock.calls).toEqual([[7], [7], [7]]);
  });

  it('hides every other cell from assistive technology', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={noop} />);
    const others = [...container.querySelectorAll('.map i')].filter((c) => c.getAttribute('role') !== 'button');
    expect(others.length).toBe(6 * 8 - 1);
    expect(others.every((c) => c.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('crops to the cells the rules use, with the window note naming the range', () => {
    const wide: MapSheet = { ...SHEET, originCol: 1, originRow: 1, cols: 30, rows: 40, usedRange: 'A1:AD40', tiles: [] };
    const rule: CoverRule = { ...RULE, watches: [{ sheet: 'Tracker', address: 'M21' }], moves: [{ sheet: 'Tracker', address: 'B19' }] };
    const { container } = render(<WorkbookMap sheet={wide} rules={[rule]} active={null} allClear={false} onOpen={noop} />);
    const rows = [...container.querySelectorAll('.map .rn')].map((r) => r.textContent).filter((t) => t !== '');
    expect(rows).toEqual(['15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25']);
    const letters = [...container.querySelectorAll('.map .h')].map((h) => h.textContent);
    expect(letters[0]).toBe('A');
    expect(letters[letters.length - 1]).toBe('AD');
    expect(container.querySelector('.map-note')?.textContent).toBe(
      'Showing A15:AD25 of the used range A1:AD40, around the cells the rules use.',
    );
  });

  it('says nothing about a crop when the sheet is no bigger than it', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={noop} />);
    expect(container.querySelector('.map-note')).toBeNull();
  });

  it('draws a sheet in blocks without headers, names the block size and keeps the ghost block a button', () => {
    const blocks: MapSheet = {
      name: 'Big',
      hidden: false,
      summary: 'x',
      mode: 'blocks',
      cols: 26,
      rows: 50,
      blockRows: 200,
      blockCols: 1,
      tiles: [{ cls: 'broken', row: 49, col: 25, range: 'Z9801:Z10000', label: 'Big!Z10000', ruleId: 1 }],
    };
    const { container } = render(<WorkbookMap sheet={blocks} rules={[]} active={null} allClear={false} onOpen={noop} />);
    expect(container.querySelector('.map .h')).toBeNull();
    expect(screen.getByText('Drawn as blocks of 200 by 1 cells.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open details for Big!Z10000, which broke a rule' })).toBeTruthy();
  });
});

describe('MapKey (Requirement 32, item 4)', () => {
  it('names the five entries in the mock order, with Broke a rule', () => {
    render(<MapKey />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Typed input',
      'Formula',
      'A rule moves it',
      'A rule watches it',
      'Broke a rule',
    ]);
  });

  it('reads Held instead of Broke a rule on the All clear card', () => {
    render(<MapKey allClear />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Typed input',
      'Formula',
      'A rule moves it',
      'A rule watches it',
      'Held',
    ]);
  });

  it('draws flat swatches with the k classes, and no svg, pattern or style attribute', () => {
    const { container } = render(<MapKey />);
    expect([...container.querySelectorAll('b')].map((b) => b.className)).toEqual(['k-t', 'k-f', 'k-mv', 'k-w', 'k-gh']);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('pattern')).toBeNull();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });
});
