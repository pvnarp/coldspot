import { describe, expect, it } from 'vitest';
import type { CellModel, SheetModel, WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../state/rulesState';
import type { RuleSpec } from '../types';
import { MAP_WINDOW_COLS, MAP_WINDOW_ROWS, mapView } from './mapTiles';
import { testableCount } from './testableCount';

// Requirement 30, criteria 1 and 4. Limit: literal workbook models; no engine run.

const num = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'number', value: 5 } });
const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const sheet = (name: string, cells: CellModel[]): SheetModel => ({ name, visibility: 'visible', cells });
const modelOf = (sheets: SheetModel[]): WorkbookModel => ({
  fileName: 'x.xlsx',
  date1904: false,
  sheets,
  names: [],
  externalLinks: [],
});
function direction(input: string, watched: string, sheetName: string): RuleSpec {
  return {
    kind: 'direction',
    input: { cell: { sheet: sheetName, address: input }, probe: { min: 0, max: 10, resolution: 1 } },
    watched: { sheet: sheetName, address: watched },
  };
}
function broken(id: number, spec: RuleSpec): RuleEntry {
  return { rule: { id, revision: 0, spec }, result: { ruleId: id, revision: 0, status: 'broken', scenariosTried: 1 } };
}
function build(model: WorkbookModel, entries: RuleEntry[]): ReturnType<typeof mapView> {
  return mapView(model, [], entries, testableCount(model, []));
}

describe('mapView addresses (Requirement 30, criterion 1)', () => {
  const model = modelOf([sheet('Tracker', [num('C5'), fx('E5'), num('C9')])]);
  const s = build(model, [broken(1, direction('C5', 'E5', 'Tracker'))]).sheets[0];

  it('keeps the sheet column and row of the first drawn column and row', () => {
    expect(s?.originCol).toBe(3);
    expect(s?.originRow).toBe(5);
    expect(s?.usedRange).toBe('C5:E9');
    expect(s?.shownRange).toBe('C5:E9');
    expect(s?.windowed).toBe(false);
  });

  it('gives each tile its sheet and real address, with the gap kept', () => {
    expect(s?.cols).toBe(3);
    expect(s?.rows).toBe(5);
    const at = (a: string) => s?.tiles.find((t) => t.address === a);
    expect(at('C5')).toMatchObject({ sheet: 'Tracker', row: 0, col: 0 });
    expect(at('E5')).toMatchObject({ sheet: 'Tracker', row: 0, col: 2, cls: 'broken' });
    expect(at('C9')).toMatchObject({ row: 4, col: 0 });
    expect(s?.tiles.some((t) => t.row === 2)).toBe(false);
  });

  it('gives a block the address of its first cell', () => {
    const big = build(modelOf([sheet('Big', [num('A1'), fx('Z10000')])]), []).sheets[0];
    expect(big?.mode).toBe('blocks');
    expect(big?.tiles.find((t) => t.cls !== 'typed' || t.row === 49)?.address).toBeTruthy();
    expect(big?.originCol).toBe(1);
    expect(big?.originRow).toBe(1);
  });
});

describe('mapView window (Requirement 30, criterion 4)', () => {
  // A thin sheet: 1 column, 60 rows, 60 cells. The rule cells sit in rows 30 and 31.
  const cells: CellModel[] = [];
  for (let r = 1; r <= 60; r += 1) cells.push(r === 31 ? fx(`A${r}`) : num(`A${r}`));
  const model = modelOf([sheet('Long', cells)]);
  const s = build(model, [broken(1, direction('A30', 'A31', 'Long'))]).sheets[0];

  it('draws a window around the rule cells, with margin, and names both ranges', () => {
    expect(MAP_WINDOW_COLS).toBe(50);
    expect(MAP_WINDOW_ROWS).toBe(50);
    expect(s?.windowed).toBe(true);
    expect(s?.usedRange).toBe('A1:A60');
    expect(s?.shownRange).toBe('A28:A33');
    expect(s?.originRow).toBe(28);
    expect(s?.rows).toBe(6);
    expect(s?.tiles.map((t) => t.address)).toEqual(['A28', 'A29', 'A30', 'A31', 'A32', 'A33']);
  });

  it('keeps the broken tile inside the window at its real address', () => {
    const tile = s?.tiles.find((t) => t.cls === 'broken');
    expect(tile).toMatchObject({ address: 'A31', row: 3, col: 0, ruleId: 1 });
  });
});
