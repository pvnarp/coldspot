// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapView } from '../../rules/view/mapTiles';
import { MapKey } from '../parts/MapKey';
import { TILE_ORDER, TILE_SHAPES } from '../parts/tileShapes';
import { WorkbookMap } from './WorkbookMap';

// Task 13.9 (Requirements 10.6, 10.8, 10.10, 10.11, 10.12, 15.8, 16.11, 16.12). Limit: jsdom and
// literal props. It does not show how the map is painted or read aloud.

afterEach(cleanup);

const MAP: MapView = {
  sheets: [
    {
      name: 'Tracker',
      hidden: false,
      summary: 'Tracker: 3 formula cells, 2 can be tested, 2 cells used by rules',
      mode: 'cells',
      cols: 3,
      rows: 2,
      blockRows: 1,
      blockCols: 1,
      tiles: [
        { cls: 'input', row: 0, col: 0 },
        { cls: 'broken', row: 0, col: 1, label: 'Tracker!C2', ruleId: 7 },
        { cls: 'cannotTest', row: 0, col: 2 },
        { cls: 'testable', row: 1, col: 0 },
        { cls: 'typed', row: 1, col: 1 },
      ],
    },
    {
      name: 'Old',
      hidden: true,
      summary: 'Old: 0 formula cells, 0 can be tested, 0 cells used by rules',
      mode: 'cells',
      cols: 1,
      rows: 1,
      blockRows: 1,
      blockCols: 1,
      tiles: [{ cls: 'typed', row: 0, col: 0 }],
    },
  ],
  broken: [{ label: 'Tracker!C2', ruleId: 7 }],
};

describe('WorkbookMap (Requirement 10, criteria 6, 10, 11, 12)', () => {
  it('draws one rect per tile with attributes and no style attribute (10.7, 16.11)', () => {
    const { container } = render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    expect(container.querySelectorAll('rect.tile')).toHaveLength(6);
    const rect = container.querySelector('rect.tile-input');
    expect(['x', 'y', 'width', 'height'].every((a) => rect?.hasAttribute(a))).toBe(true);
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
    expect(container.querySelector('svg')?.hasAttribute('xmlns')).toBe(false);
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 42 28');
  });

  it('shows each sheet in order with its name, "(hidden)" and its text summary (10.6, 10.12)', () => {
    render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(['Tracker', 'Old (hidden)']);
    expect(screen.getByText('Tracker: 3 formula cells, 2 can be tested, 2 cells used by rules')).toBeTruthy();
  });

  it('gives the broken tile a button role, its name and a ghost (10.10, 10.11)', () => {
    const { container } = render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    const button = screen.getByRole('button', { name: 'Open details for Tracker!C2' });
    expect(button.getAttribute('tabindex')).toBe('0');
    expect(button.querySelector('.ghost-tile')).not.toBeNull();
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(1);
    expect(button.querySelectorAll('.ghost-tile .ghost-icon')).toHaveLength(1);
    expect(container.querySelectorAll('.ghost-tile .ghost-icon')).toHaveLength(1);
  });

  it('opens the detail of the rule on click, Enter and Space, and on no other key (10.11)', () => {
    const onOpen = vi.fn();
    render(<WorkbookMap map={MAP} onOpen={onOpen} />);
    const button = screen.getByRole('button', { name: 'Open details for Tracker!C2' });
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyDown(button, { key: 'a' });
    expect(onOpen.mock.calls).toEqual([[7], [7], [7]]);
  });

  it('hides the other tiles from assistive technology (10.12)', () => {
    const { container } = render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    const others = [...container.querySelectorAll('rect.tile')].filter((r) => r.closest('[role="button"]') === null);
    expect(others).toHaveLength(5);
    expect(others.every((r) => r.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('lists the broken cells as text under the maps (10.10)', () => {
    render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    expect(screen.getByText('Broken: Tracker!C2')).toBeTruthy();
  });

  it('gives each sheet a focusable, named scroll frame (15.8)', () => {
    const { container } = render(<WorkbookMap map={MAP} onOpen={() => undefined} />);
    const frames = container.querySelectorAll('.map-frame');
    expect(frames).toHaveLength(2);
    expect(frames[0]?.getAttribute('tabindex')).toBe('0');
    expect(frames[0]?.getAttribute('aria-label')).toBe('Map of Tracker');
    expect(frames[0]?.getAttribute('role')).toBe('group');
  });

  it('names the range of a block that holds a broken cell (10.13)', () => {
    const blocks: MapView = {
      sheets: [
        {
          name: 'Big',
          hidden: false,
          summary: 'Big: 1 formula cells, 1 can be tested, 2 cells used by rules',
          mode: 'blocks',
          cols: 26,
          rows: 50,
          blockRows: 200,
          blockCols: 1,
          tiles: [{ cls: 'broken', row: 49, col: 25, range: 'Z9801:Z10000', label: 'Big!Z10000', ruleId: 1 }],
        },
      ],
      broken: [{ label: 'Big!Z10000', ruleId: 1 }],
    };
    render(<WorkbookMap map={blocks} onOpen={() => undefined} />);
    expect(screen.getByText('Broken block: Z9801:Z10000')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open details for Big!Z10000' })).toBeTruthy();
  });
});

describe('MapKey (Requirement 10, criterion 8)', () => {
  it('names the five classes in order', () => {
    render(<MapKey />);
    const names = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(names).toEqual(['Broken cell', 'Rule input', "Can't test formula", 'Testable formula', 'Typed-in value']);
    expect(TILE_ORDER.map((c) => TILE_SHAPES[c].name)).toEqual(names);
  });

  it('draws each class with the same classes as its tile, a different shape each, and defs with patterns', () => {
    const { container } = render(<MapKey />);
    const swatches = [...container.querySelectorAll('rect.tile')].map((r) => r.getAttribute('class'));
    expect(swatches).toEqual(TILE_ORDER.map((c) => `tile tile-${c}`));
    const shapes = TILE_ORDER.map((c) => TILE_SHAPES[c].pattern);
    expect(new Set(shapes.map((s) => String(s))).size).toBeGreaterThanOrEqual(3);
    for (const p of shapes) if (p !== null) expect(container.querySelector(`defs pattern#${p}`)).not.toBeNull();
    expect(container.querySelector('[xmlns]')).toBeNull();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
    expect(container.innerHTML).not.toMatch(/href="(?!#)|data:/);
  });
});
