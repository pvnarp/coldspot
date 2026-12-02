import { describe, expect, it } from 'vitest';
import { cannotTestFinding, type Finding } from '../../model/findings';
import type { CellModel, SheetModel, WorkbookModel } from '../../model/workbook';
import { testableCount } from './testableCount';

function formula(address: string, arrayRange?: string): CellModel {
  return arrayRange === undefined
    ? { address, kind: 'formula', formula: 'A1+1' }
    : { address, kind: 'formula', formula: 'A1+1', arrayRange };
}
function constant(address: string, value = 1): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function sheet(name: string, cells: CellModel[], visibility: SheetModel['visibility'] = 'visible'): SheetModel {
  return { name, visibility, cells };
}
function model(sheets: SheetModel[]): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names: [], externalLinks: [] };
}
function mark(sheetName: string, address: string, reason: 'unparsable' | 'volatile' = 'unparsable'): Finding {
  return cannotTestFinding(
    { sheet: sheetName, address },
    'A1+1',
    reason === 'unparsable' ? { type: 'unparsable' } : { type: 'volatile', functions: ['NOW'] },
  );
}

describe('testableCount (Requirement 9)', () => {
  it('counts formula cells, not constants (9.1, 9.6)', () => {
    const count = testableCount(model([sheet('S', [constant('A1'), formula('B1'), formula('B2')])]), []);
    expect(count.total).toEqual({ t: 2, n: 2 });
    expect(count.sheets).toEqual([{ name: 'S', hidden: false, pair: { t: 2, n: 2 } }]);
  });

  it('counts a marked formula as not testable, whatever the reason (9.2, 9.3)', () => {
    const m = model([sheet('S', [formula('B1'), formula('B2'), formula('B3')])]);
    const count = testableCount(m, [mark('S', 'B1'), mark('S', 'B2', 'volatile')]);
    expect(count.total).toEqual({ t: 1, n: 3 });
  });

  it('counts a formula with two marks once (9.12)', () => {
    const m = model([sheet('S', [formula('B1'), formula('B2')])]);
    const count = testableCount(m, [mark('S', 'B1'), mark('S', 'B1', 'volatile')]);
    expect(count.total).toEqual({ t: 1, n: 2 });
  });

  it('counts an array formula once, as its anchor (9.4)', () => {
    const m = model([sheet('S', [formula('F1', 'F1:F3'), formula('B1')])]);
    const count = testableCount(m, [mark('S', 'F1')]);
    expect(count.total).toEqual({ t: 1, n: 2 });
  });

  it('includes hidden sheets in model order (9.1, 9.7)', () => {
    const m = model([
      sheet('One', [formula('A1')]),
      sheet('Two', [formula('A1'), formula('A2')], 'hidden'),
      sheet('Three', [formula('A1')], 'veryHidden'),
    ]);
    const count = testableCount(m, [mark('Two', 'A2')]);
    expect(count.sheets.map((s) => [s.name, s.hidden, s.pair.t, s.pair.n])).toEqual([
      ['One', false, 1, 1],
      ['Two', true, 1, 2],
      ['Three', true, 1, 1],
    ]);
    expect(count.total).toEqual({ t: 3, n: 4 });
  });

  it('matches a sheet name that differs only in case, as the cell index does (design, open point)', () => {
    const m = model([sheet('Data', [formula('A1'), formula('A2')])]);
    const count = testableCount(m, [mark('DATA', 'A1')]);
    expect(count.total).toEqual({ t: 1, n: 2 });
  });

  it('does not lower t for an error-value, lookup or other Finding (9.5)', () => {
    const m = model([sheet('S', [formula('B1')])]);
    const findings: Finding[] = [
      { kind: 'errorValue', cell: { sheet: 'S', address: 'B1' }, formula: 'A1', code: '#DIV/0!', message: 'm' },
      { kind: 'lookupWarning', cell: { sheet: 'S', address: 'B1' }, formula: 'A1', functions: ['VLOOKUP'], message: 'm' },
    ];
    expect(testableCount(m, findings).total).toEqual({ t: 1, n: 1 });
  });

  it('ignores a mark on a cell that is not a formula cell, and changes no argument (9.6, 9.8)', () => {
    const m = model([sheet('S', [constant('A1'), formula('B1')])]);
    const findings = [mark('S', 'A1'), mark('S', 'Z9')];
    const before = JSON.stringify([m, findings]);
    expect(testableCount(m, findings).total).toEqual({ t: 1, n: 1 });
    expect(JSON.stringify([m, findings])).toBe(before);
  });
});
