import { describe, expect, it } from 'vitest';
import { cannotTestFinding, type Finding } from '../../model/findings';
import type { CellModel, SheetModel, WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../state/rulesState';
import type { RuleSpec } from '../types';
import { TILE_LIMIT, mapView, type MapTileView } from './mapTiles';
import { testableCount } from './testableCount';

const num = (address: string, value = 5): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const text = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'text', value: 'x' } });
const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const sheet = (name: string, cells: CellModel[], visibility: SheetModel['visibility'] = 'visible'): SheetModel => ({
  name,
  visibility,
  cells,
});
const modelOf = (sheets: SheetModel[]): WorkbookModel => ({
  fileName: 'x.xlsx',
  date1904: false,
  sheets,
  names: [],
  externalLinks: [],
});

function direction(input: string, watched: string, sheetName = 'S'): RuleSpec {
  return {
    kind: 'direction',
    input: { cell: { sheet: sheetName, address: input }, probe: { min: 0, max: 10, resolution: 1 } },
    watched: { sheet: sheetName, address: watched },
  };
}
function entry(id: number, spec: RuleSpec, status: 'broken' | 'holds' | null): RuleEntry {
  return {
    rule: { id, revision: 0, spec },
    result: status === null ? null : { ruleId: id, revision: 0, status, scenariosTried: 1 },
  };
}
function build(model: WorkbookModel, findings: Finding[], entries: RuleEntry[]): ReturnType<typeof mapView> {
  return mapView(model, findings, entries, testableCount(model, findings));
}
const byPos = (tiles: MapTileView[], row: number, col: number): MapTileView | undefined =>
  tiles.find((t) => t.row === row && t.col === col);

describe('mapView, cells mode (Requirement 10, criteria 6, 7, 9, 10, 12)', () => {
  const model = modelOf([sheet('S', [num('B2'), fx('C2'), fx('D2'), fx('E2'), text('B3')])]);
  const mark = cannotTestFinding({ sheet: 'S', address: 'D2' }, 'A1', { type: 'unparsable' });
  const view = build(model, [mark], [entry(1, direction('B2', 'C2'), 'broken')]);
  const s = view.sheets[0];

  it('gives one tile per non-empty cell, shifted to the used range, none for an empty cell (10.7)', () => {
    expect(s?.mode).toBe('cells');
    expect(s?.tiles).toHaveLength(5);
    expect(s?.cols).toBe(4);
    expect(s?.rows).toBe(2);
    expect(byPos(s?.tiles ?? [], 1, 1)).toBeUndefined();
  });

  it('classes each cell by the first match: broken, input, cannotTest, testable, typed (10.9)', () => {
    const tiles = s?.tiles ?? [];
    expect(byPos(tiles, 0, 1)?.cls).toBe('broken');
    expect(byPos(tiles, 0, 0)?.cls).toBe('input');
    expect(byPos(tiles, 0, 2)?.cls).toBe('cannotTest');
    expect(byPos(tiles, 0, 3)?.cls).toBe('testable');
    expect(byPos(tiles, 1, 0)?.cls).toBe('typed');
  });

  it('names the broken tile and lists it in Rule order (10.10)', () => {
    expect(byPos(s?.tiles ?? [], 0, 1)).toMatchObject({ label: 'S!C2', ruleId: 1 });
    expect(view.broken).toEqual([{ label: 'S!C2', ruleId: 1 }]);
  });

  it('writes the per-sheet summary with the used-by-rules count (10.12)', () => {
    expect(s?.summary).toBe('S: 3 formula cells, 2 can be tested, 2 cells used by rules');
  });

  it('shows a rule with no resolving binding as no input and no broken cell', () => {
    const bad = build(model, [], [entry(1, direction('Z99', 'C2'), 'broken')]);
    expect(bad.broken).toEqual([]);
    expect(bad.sheets[0]?.tiles.some((t) => t.cls === 'broken' || t.cls === 'input')).toBe(false);
  });

  it('does not mark a rule that holds, or one not checked yet', () => {
    const v = build(model, [], [entry(1, direction('B2', 'C2'), 'holds'), entry(2, direction('B2', 'E2'), null)]);
    expect(v.broken).toEqual([]);
    expect(byPos(v.sheets[0]?.tiles ?? [], 0, 1)?.cls).toBe('testable');
    expect(byPos(v.sheets[0]?.tiles ?? [], 0, 0)?.cls).toBe('input');
  });

  it('keeps sheet order and marks a hidden sheet', () => {
    const m = modelOf([sheet('One', [num('A1')]), sheet('Two', [num('A1')], 'hidden')]);
    const v = build(m, [], []);
    expect(v.sheets.map((x) => [x.name, x.hidden])).toEqual([['One', false], ['Two', true]]);
  });
});

describe('mapView, blocks mode (Requirement 10, criterion 13)', () => {
  const model = modelOf([sheet('Big', [num('A1'), fx('Z10000')])]);
  const view = build(model, [], [entry(1, direction('A1', 'Z10000', 'Big'), 'broken')]);
  const s = view.sheets[0];

  it('switches above TILE_LIMIT and caps the grid at 50 by 50', () => {
    expect(TILE_LIMIT).toBe(2500);
    expect(s?.mode).toBe('blocks');
    expect(s?.rows).toBe(50);
    expect(s?.cols).toBe(26);
    expect(s?.blockRows).toBe(200);
    expect(s?.blockCols).toBe(1);
  });

  it('keeps the broken cell in a marked block named by its range, and in the list', () => {
    const block = s?.tiles.find((t) => t.cls === 'broken');
    expect(block).toMatchObject({ row: 49, col: 25, range: 'Z9801:Z10000', ruleId: 1 });
    expect(view.broken).toEqual([{ label: 'Big!Z10000', ruleId: 1 }]);
    expect(s?.tiles).toHaveLength(2);
  });
});
