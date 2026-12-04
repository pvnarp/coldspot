import { describe, expect, it } from 'vitest';
import type { ResolvedBinding } from '../types';
import { bindingCells, coverCellsLine, coverRule, coverTitle, sheetDot, type CoverRule } from './coverRules';
import { cropSheet } from './mapCrop';
import type { MapSheet } from './mapTiles';

// Requirement 32, items 2, 3 and 6: the cover rows, the sheet dots and the crop window. Pure functions;
// no DOM. Limit: literal bindings; the rendered rows are checked in Overview.test.tsx.

const cell = (address: string, sheet = 'Tracker'): { sheet: string; address: string } => ({ sheet, address });
const probe = { min: 0, max: 10, resolution: 1 };
const OFFSETTING: ResolvedBinding = {
  kind: 'offsetting',
  watched: cell('m21'),
  base: { cell: cell('B19'), load: 1, probe },
  refund: cell('B20'),
  rebooking: cell('B21'),
  refundLoad: 0,
  rebookingLoad: 0,
  refundAmount: probe,
};

describe('cover rows', () => {
  it('names the watched cell and the moved cells in the rule order, as canonical A1', () => {
    const rule = coverRule(1, 1, 'broken', OFFSETTING);
    expect(rule.watches).toEqual([cell('M21')]);
    expect(rule.moves).toEqual([cell('B19'), cell('B20'), cell('B21')]);
    expect(coverCellsLine(rule, 'Tracker')).toBe('Watches M21. Moves B19, B20 and B21.');
  });

  it('takes the total as the watched cell of a totals rule, and drops a repeated moved cell', () => {
    const totals: ResolvedBinding = {
      kind: 'totals',
      total: cell('C9'),
      rows: [],
      inputs: [
        { cell: cell('C1'), load: 1, probe },
        { cell: cell('C1'), load: 1, probe },
      ],
    };
    expect(bindingCells(totals)).toEqual({ watches: [cell('C9')], moves: [cell('C1')] });
  });

  it('writes the sheet name on a cell that is not on the sheet shown', () => {
    const rule = coverRule(2, 2, 'cant', { ...OFFSETTING, watched: cell('C4', 'Summary') } as ResolvedBinding);
    expect(coverCellsLine(rule, 'Tracker')).toBe('Watches Summary!C4. Moves B19, B20 and B21.');
  });

  it('says "and N more" past six cells and names nothing for a rule with no binding', () => {
    const many = (n: number): CoverRule => ({
      ...coverRule(1, 1, 'holds', undefined),
      watches: [cell('A1')],
      moves: Array.from({ length: n }, (_, i) => cell(`B${String(i + 1)}`)),
    });
    expect(coverCellsLine(many(8), 'Tracker')).toBe('Watches A1. Moves B1, B2, B3, B4, B5, B6 and 2 more.');
    expect(coverCellsLine(coverRule(1, 1, 'none', undefined), 'Tracker')).toBe('');
  });

  it('titles each status in the mock words', () => {
    const t = (status: CoverRule['status']): string => coverTitle({ ...coverRule(3, 3, status, undefined) });
    expect([t('broken'), t('holds'), t('cant')]).toEqual(['Rule 3 broke', 'Rule 3 held', 'Rule 3 could not be tested']);
  });
});

describe('sheet dots', () => {
  const on = (sheet: string, status: CoverRule['status']): CoverRule => ({ ...coverRule(1, 1, status, undefined), watches: [cell('A1', sheet)] });

  it('is broken before holds before cant before plain, by the sheet of the watched cell', () => {
    expect(sheetDot('Tracker', [on('Tracker', 'holds'), on('Tracker', 'broken')])).toBe('broken');
    expect(sheetDot('Tracker', [on('Tracker', 'cant'), on('Tracker', 'holds')])).toBe('holds');
    expect(sheetDot('Tracker', [on('Tracker', 'cant')])).toBe('cant');
    expect(sheetDot('Tracker', [on('Other', 'broken'), on('Tracker', 'none')])).toBe('plain');
    expect(sheetDot('tracker', [on('Tracker', 'holds')])).toBe('holds');
  });
});

describe('the crop window', () => {
  const sheet: MapSheet = {
    name: 'Tracker',
    hidden: false,
    summary: '',
    mode: 'cells',
    originCol: 1,
    originRow: 1,
    cols: 20,
    rows: 40,
    blockRows: 1,
    blockCols: 1,
    tiles: [],
  };

  it('keeps 4 rows around the cells the rules use and every drawn column', () => {
    expect(cropSheet(sheet, [{ col: 2, row: 19 }, { col: 13, row: 21 }])).toEqual({ col: 1, row: 15, cols: 20, rows: 11 });
    expect(cropSheet(sheet, [{ col: 20, row: 40 }])).toEqual({ col: 1, row: 36, cols: 20, rows: 5 });
  });

  it('ignores cells outside the drawn range, and shows the top left for a sheet no rule uses', () => {
    expect(cropSheet(sheet, [{ col: 99, row: 99 }])).toEqual({ col: 1, row: 1, cols: 20, rows: 13 });
    expect(cropSheet({ ...sheet, cols: 5, rows: 3 }, [])).toEqual({ col: 1, row: 1, cols: 5, rows: 3 });
  });

  it('has no crop for blocks or an empty sheet', () => {
    expect(cropSheet({ ...sheet, mode: 'blocks' }, [])).toBeNull();
    expect(cropSheet({ ...sheet, cols: 0, rows: 0 }, [])).toBeNull();
  });
});
