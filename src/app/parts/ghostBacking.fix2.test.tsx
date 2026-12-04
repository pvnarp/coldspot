// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CoverRule } from '../../rules/view/coverRules';
import type { MapSheet } from '../../rules/view/mapTiles';
import { WorkbookMap } from '../screens/WorkbookMap';
import { GhostMarker } from './GhostMarker';

// PR #94 fix round 2 (task 13.11; Requirement 16.5). A nested svg paints no CSS background, so the tile
// form draws its backing as a shape. Limit: jsdom checks the markup only. It does not show a painted colour.

afterEach(cleanup);

const SHEET: MapSheet = {
  name: 'Tracker',
  hidden: false,
  summary: 'Tracker: 1 formula cell, 1 can be tested, 1 cell used by rules',
  mode: 'cells',
  originCol: 1,
  originRow: 1,
  cols: 2,
  rows: 1,
  blockRows: 1,
  blockCols: 1,
  tiles: [
    { cls: 'input', row: 0, col: 0, address: 'A1' },
    { cls: 'broken', row: 0, col: 1, label: 'Tracker!C2', ruleId: 7, address: 'B1' },
  ],
};
const RULE: CoverRule = { id: 7, number: 1, status: 'broken', watches: [{ sheet: 'Tracker', address: 'B1' }], moves: [], notes: [] };

function expectBackingFirst(marker: Element): void {
  const first = marker.firstElementChild;
  expect(first?.tagName.toLowerCase()).toBe('rect');
  expect(first?.getAttribute('class')).toBe('ghost-backing');
  expect(first?.hasAttribute('style')).toBe(false);
  expect(marker.querySelectorAll('.ghost-backing')).toHaveLength(1);
  const icon = marker.querySelector('.ghost-icon');
  expect(icon).not.toBeNull();
  expect(first?.compareDocumentPosition(icon as Element) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
}

describe('the ghost tile form paints its own backing (Requirement 16.5)', () => {
  it('GhostMarker tile: one backing rect, first child, no style attribute, icon after it', () => {
    const { container } = render(<GhostMarker name="Broken cell" size="tile" />);
    const marker = container.querySelector('svg.ghost-tile');
    expect(marker).not.toBeNull();
    expectBackingFirst(marker as Element);
    expect(marker?.querySelectorAll('[style]')).toHaveLength(0);
    expect(marker?.getAttribute('role')).toBe('img');
    expect(marker?.getAttribute('aria-label')).toBe('Broken cell');
    expect(marker?.getAttribute('focusable')).toBe('false');
    expect(marker?.hasAttribute('xmlns')).toBe(false);
  });

  it('GhostMarker inline has no backing', () => {
    const { container } = render(<GhostMarker name="Broken cell" />);
    expect(container.querySelectorAll('.ghost-backing')).toHaveLength(0);
  });

  it('the Workbook_Map ghost cell needs no backing: the cell is the backing, with the ghost svg inside (Requirement 32.4)', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[RULE]} active={null} allClear={false} onOpen={() => undefined} />);
    const button = screen.getByRole('button', { name: 'Open details for Tracker!C2, which broke a rule' });
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(container.querySelectorAll('.ghost-backing')).toHaveLength(0);
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });
});
