import { describe, expect, it } from 'vitest';
import type { CellModel, SheetModel, WorkbookModel } from '../model/workbook';
import { MAX_ALLOCATION, planLoad } from './planLoad';

function num(address: string): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value: 1 } };
}

function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}

function workbook(sheets: SheetModel[]): WorkbookModel {
  return { fileName: 'test.xlsx', date1904: false, sheets, names: [], externalLinks: [] };
}

describe('planLoad', () => {
  it('loads a normal workbook', () => {
    const a = sheet('Sheet1', [num('A1'), num('B2')]);
    const b = sheet('Other', [num('C3')]);
    expect(planLoad(workbook([a, b]))).toEqual({ loadable: [a, b], failed: [] });
  });

  it('loads a sheet with no cells', () => {
    const a = sheet('Empty', []);
    expect(planLoad(workbook([a]))).toEqual({ loadable: [a], failed: [] });
  });

  it('fails both sheets whose names differ only in ASCII letter case', () => {
    const plan = planLoad(workbook([sheet('S', [num('A1')]), sheet('s', [num('A1')]), sheet('T', [])]));
    expect(plan.failed).toEqual([
      { name: 'S', reason: 'duplicate_name' },
      { name: 's', reason: 'duplicate_name' },
    ]);
    expect(plan.loadable.map((s) => s.name)).toEqual(['T']);
  });

  it('fails both sheets whose names differ only in non-ASCII letter case', () => {
    const plan = planLoad(workbook([sheet('É', []), sheet('é', [])]));
    expect(plan.failed).toEqual([
      { name: 'É', reason: 'duplicate_name' },
      { name: 'é', reason: 'duplicate_name' },
    ]);
    expect(plan.loadable).toEqual([]);
  });

  it('does not treat ß and SS as the same sheet', () => {
    expect(planLoad(workbook([sheet('ß', []), sheet('SS', [])])).failed).toEqual([]);
  });

  it('counts one slot per row up to the last used row plus the length of each used row', () => {
    // Row 1048576 holds column 1: 1048576 + 1 slots, then a second sheet adds rows.
    const ok = sheet('Ok', [num('A1048576')]);
    expect(planLoad(workbook([ok])).failed).toEqual([]);
    // 64 rows of 16384 columns on top of 1048576 rows: 1048576 + 64 * 16384 = 2097152 > limit.
    const wide: CellModel[] = [];
    for (let row = 1; row <= 63; row += 1) wide.push(num(`XFD${row}`));
    wide.push(num('XFD1048576'));
    const big = sheet('Big', wide);
    expect(1048576 + 64 * 16384).toBeGreaterThan(MAX_ALLOCATION);
    expect(planLoad(workbook([big])).failed).toEqual([{ name: 'Big', reason: 'too_large' }]);
  });

  it('loads a lone cell at XFD1048576 (1064960 slots)', () => {
    const lone = sheet('Lone', [num('XFD1048576')]);
    expect(1048576 + 16384).toBe(1_064_960);
    expect(planLoad(workbook([lone]))).toEqual({ loadable: [lone], failed: [] });
  });

  it('fails 123 rows that each reach XFD (2015355 slots) as too_large', () => {
    const cells: CellModel[] = [];
    for (let row = 1; row <= 123; row += 1) cells.push(num(`XFD${row}`));
    expect(123 + 123 * 16384).toBe(2_015_355);
    expect(planLoad(workbook([sheet('Wide', cells)])).failed).toEqual([
      { name: 'Wide', reason: 'too_large' },
    ]);
  });

  it('accepts a sheet at exactly the allocation limit and rejects one more column on all 1000 rows', () => {
    // 1000 rows of 1999 columns: 1000 + 1000 * 1999 = 2000000 slots.
    const cells = (columns: string): CellModel[] => {
      const out: CellModel[] = [];
      for (let row = 1; row <= 1000; row += 1) out.push(num(`${columns}${row}`));
      return out;
    };
    // Column BXW is 1999 (B=2, X=24, W=23: 2*676 + 24*26 + 23 = 1999).
    expect(planLoad(workbook([sheet('At', cells('BXW'))])).failed).toEqual([]);
    expect(planLoad(workbook([sheet('Over', cells('BXX'))])).failed).toEqual([
      { name: 'Over', reason: 'too_large' },
    ]);
  });

  it('PR #28 review round 1, should fix 7: extending a single row by one column past the exact limit fails', () => {
    // Column BXW is 1999, so 1000 rows at BXW are exactly 2000000 slots. Row 1 at BXX adds one slot.
    const cells: CellModel[] = [num('BXX1')];
    for (let row = 2; row <= 1000; row += 1) cells.push(num(`BXW${row}`));
    expect(1000 + 999 * 1999 + 2000).toBe(MAX_ALLOCATION + 1);
    expect(planLoad(workbook([sheet('Over', cells)])).failed).toEqual([{ name: 'Over', reason: 'too_large' }]);
    cells[0] = num('BXW1');
    expect(planLoad(workbook([sheet('At', cells)])).failed).toEqual([]);
  });

  it('fails a sheet with an address outside the limits of 8.2', () => {
    for (const address of ['XFE1', 'A1048577', 'A0', 'A01', 'Sheet1!A1', 'A1:B2', '']) {
      expect(planLoad(workbook([sheet('Bad', [num(address)])])).failed).toEqual([
        { name: 'Bad', reason: 'out_of_range' },
      ]);
    }
  });

  it('fails a sheet whose array range is outside the limits', () => {
    const anchor: CellModel = { address: 'A1', kind: 'formula', formula: 'B1:B2', arrayRange: 'A1:A1048577' };
    expect(planLoad(workbook([sheet('Arr', [anchor])])).failed).toEqual([
      { name: 'Arr', reason: 'out_of_range' },
    ]);
    const fine: CellModel = { address: 'A1', kind: 'formula', formula: 'B1:B2', arrayRange: 'A1:A2' };
    expect(planLoad(workbook([sheet('Arr', [fine])])).failed).toEqual([]);
  });

  it('PR #28 review round 5, should fix: an array range of three endpoints is out_of_range, like a range outside the limits', () => {
    for (const arrayRange of ['A1:B2:C3', 'A1:A2:', ':A1', 'A1:']) {
      const anchor: CellModel = { address: 'A1', kind: 'formula', formula: 'B1:B2', arrayRange };
      expect(planLoad(workbook([sheet('Arr', [anchor])])).failed).toEqual([
        { name: 'Arr', reason: 'out_of_range' },
      ]);
    }
    for (const arrayRange of ['A1', 'A1:A2', 'A2:A1']) {
      const anchor: CellModel = { address: 'A1', kind: 'formula', formula: 'B1:B2', arrayRange };
      expect(planLoad(workbook([sheet('Arr', [anchor])])).failed).toEqual([]);
    }
  });

  it('lists only the failing sheets of a mixed workbook, in model order', () => {
    const good = sheet('Good', [num('A1')]);
    const plan = planLoad(
      workbook([sheet('X', [num('XFE1')]), good, sheet('d', []), sheet('D', []), sheet('Last', [num('B1')])]),
    );
    expect(plan.failed).toEqual([
      { name: 'X', reason: 'out_of_range' },
      { name: 'd', reason: 'duplicate_name' },
      { name: 'D', reason: 'duplicate_name' },
    ]);
    expect(plan.loadable.map((s) => s.name)).toEqual(['Good', 'Last']);
  });

  it('gives an out-of-range duplicate sheet the out_of_range reason', () => {
    const plan = planLoad(workbook([sheet('a', [num('XFE1')]), sheet('A', [])]));
    expect(plan.failed).toEqual([
      { name: 'a', reason: 'out_of_range' },
      { name: 'A', reason: 'duplicate_name' },
    ]);
  });
});
