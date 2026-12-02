/**
 * Feature: guided-check-ui, Property 12: Every non-empty cell has one tile with one class, and the
 * ghost marks the broken cells
 * Feature: guided-check-ui, Property 13: A large sheet is drawn as blocks that still hold the broken cell
 * Validates: Requirements 10.7, 10.9, 10.10, 10.13, 10.18, 10.19
 *
 * Property 12 generator: sheets of up to 24 cells (a 4 by 6 grid), and, in a second property, sheets
 * of 1,200 to 2,150 distinct cells on a 50 by 50 grid, plus a fixed fully populated 2,500 cell
 * sheet (the scale the task names). Cells are constants, formulas, empties, array anchors with a
 * multi-cell `arrayRange` (up to 3 by 3), and some formulas marked cannot-test. Rules are of the five shapes
 * (Direction, Bounds, Totals, Offsetting_Pair with its refund range, Resort) whose cells may or may not bind, with
 * results Broken, Holds or none. Oracle: a classifier written here as a function of one cell and the
 * sets of marked, input and broken cells, with per-class counts made separately. The test takes
 * "binds or not" from `validateBinding` (spec 2) and the cell sets from the rule text, not from the
 * binding, so the map code is not asked to confirm itself.
 * Property 13 generator: sparse sheets with a few cells far apart (used ranges of 2,501 to 200,000
 * cells) and a Broken rule on a random cell. Oracle: block of a cell recomputed here from
 * `blockRows` and `blockCols` of a grid capped at 50 by 50. Fixed cases: populated 1 by 10,000 and
 * 10,000 by 1 sheets with a Broken cell first, in the middle and last.
 * Limits: runs on the model only. Shrinks to the smallest sheet.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cannotTestFinding, type Finding } from '../../model/findings';
import { formatCellAddress, parseCellAddress } from '../../model/address';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import type { RuleEntry } from '../state/rulesState';
import type { RuleSpec, RuleStatus } from '../types';
import { TILE_LIMIT, mapView, type MapTileView, type TileClass } from './mapTiles';
import { testableCount } from './testableCount';

const COLS = 4;
const ROWS = 6;
const probe = { min: 0, max: 10, resolution: 1 };
const at = (address: string): { sheet: string; address: string } => ({ sheet: 'S', address });
const addr = (col: number, row: number): string => formatCellAddress(col, row);

function modelOf(cells: CellModel[]): WorkbookModel {
  return {
    fileName: 'x.xlsx',
    date1904: false,
    sheets: [{ name: 'S', visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}
function entryOf(id: number, spec: RuleSpec, status: RuleStatus | null): RuleEntry {
  return {
    rule: { id, revision: 0, spec },
    result: status === null ? null : { ruleId: id, revision: 0, status, scenariosTried: 1 },
  };
}

// ---- Property 12 ----

const arbAddressIn = (cols: number, rows: number): fc.Arbitrary<string> =>
  fc.tuple(fc.integer({ min: 1, max: cols }), fc.integer({ min: 1, max: rows })).map(([c, r]) => addr(c, r));

// One rule: its spec, and the cells the test says it uses as inputs and (if Broken) as the break.
interface RuleCase {
  spec: RuleSpec;
  inputs: string[];
  watched: string;
}
const ruleCaseOf = (kind: number, a: string, b: string, c: string, d: string): RuleCase => {
  switch (kind) {
    case 0:
      return { spec: { kind: 'direction', input: { cell: at(a), probe }, watched: at(b) }, inputs: [a], watched: b };
    case 1:
      return {
        spec: { kind: 'bounds', watched: at(b), lower: 0, upper: 9, inputs: [{ target: { sheet: 'S', range: a }, probe }] },
        inputs: [a],
        watched: b,
      };
    case 2:
      return {
        spec: {
          kind: 'totals',
          total: at(b),
          rows: [{ sheet: 'S', range: c }],
          inputs: [{ target: { sheet: 'S', range: a }, probe }],
        },
        inputs: [a],
        watched: b,
      };
    case 3:
      return {
        spec: {
          kind: 'unchanged',
          pattern: 'offsettingPair',
          watched: at(b),
          base: { cell: at(a), probe },
          refund: at(c),
          rebooking: at(d),
          // Without a refund range every Offsetting_Pair fails validation (probe_range_missing).
          refundAmount: probe,
        },
        inputs: [a, c, d],
        watched: b,
      };
    default: {
      // A block of two rows, so validation can accept it (fewer than two rows is rejected).
      const first = parseCellAddress(a);
      const below = first.ok ? addr(first.column, first.row + 1) : a;
      return {
        spec: { kind: 'unchanged', pattern: 'resort', watched: at(b), sortBlock: { sheet: 'S', range: `${a}:${below}` } },
        inputs: [a, below],
        watched: b,
      };
    }
  }
};
const arbRuleCaseIn = (cols: number, rows: number): fc.Arbitrary<RuleCase> => {
  const a = arbAddressIn(cols, rows);
  return fc.tuple(fc.nat(4), a, a, a, a).map(([kind, w, x, y, z]) => ruleCaseOf(kind, w, x, y, z));
};

// Cells of the five kinds. An array anchor covers one cell or a block of up to 3 by 3 cells, so
// `arrayRange` is multi-cell most of the time.
const arbCellsIn = (cols: number, rows: number, minLength: number, maxLength: number): fc.Arbitrary<CellModel[]> =>
  fc
    .array(
      fc.tuple(
        arbAddressIn(cols, rows),
        fc.constantFrom('const', 'formula', 'formulaMarked', 'array'),
        fc.integer({ min: 0, max: 2 }),
        fc.integer({ min: 0, max: 2 }),
      ),
      { minLength, maxLength },
    )
    .map((list) => {
      const seen = new Map<string, { k: string; dc: number; dr: number }>();
      for (const [a, k, dc, dr] of list) seen.set(a, { k, dc, dr });
      return [...seen.entries()].map(([a, { k, dc, dr }]): CellModel => {
        if (k === 'const') return { address: a, kind: 'constant', value: { type: 'number', value: 3 } };
        if (k === 'array') {
          const p = parseCellAddress(a);
          const end = p.ok ? addr(p.column + dc, p.row + dr) : a;
          return { address: a, kind: 'formula', formula: 'array:1', arrayRange: `${a}:${end}` };
        }
        return { address: a, kind: 'formula', formula: `${k}:1` };
      });
    });

const classOf = (isBroken: boolean, isInput: boolean, isMarked: boolean, isFormula: boolean): TileClass => {
  if (isBroken) return 'broken';
  if (isInput) return 'input';
  if (isFormula) return isMarked ? 'cannotTest' : 'testable';
  return 'typed';
};

const arbStatus = fc.constantFrom<RuleStatus | null>('broken', 'holds', 'cantTest', 'notRun', null);

// Property 12 body: the map of `cells` under `rules`, against the classifier written here.
function verifyMap(cells: CellModel[], rules: [RuleCase, RuleStatus | null][]): void {
  const model = modelOf(cells);
  const findings: Finding[] = cells
    .filter((c) => c.kind === 'formula' && c.formula.startsWith('formulaMarked'))
    .map((c) => cannotTestFinding(at(c.address), 'x', { type: 'unparsable' }));
  const entries = rules.map(([rc, status], i) => entryOf(i + 1, rc.spec, status));
  const index = buildCellIndex(model);
  const inputSet = new Set<string>();
  const brokenSet = new Set<string>();
  rules.forEach(([rc, status], i) => {
    const binds = validateBinding(entries[i]?.rule.spec ?? rc.spec, index).ok;
    if (!binds) return;
    rc.inputs.forEach((a) => inputSet.add(a));
    if (status === 'broken') brokenSet.add(rc.watched);
  });
  const view = mapView(model, findings, entries, testableCount(model, findings));
  const sheet = view.sheets[0];
  expect(sheet?.mode).toBe('cells');
  expect(sheet?.tiles.length).toBe(cells.length);
  const marked = new Set(findings.map((f) => (f.kind === 'cannotTest' ? f.cell.address : '')));
  const expectedCounts: Record<TileClass, number> = { broken: 0, input: 0, cannotTest: 0, testable: 0, typed: 0 };
  let minRow = Infinity;
  let minCol = Infinity;
  for (const c of cells) {
    const p = parseCellAddress(c.address);
    if (p.ok) {
      minRow = Math.min(minRow, p.row);
      minCol = Math.min(minCol, p.column);
    }
  }
  const tilesAt = new Map<string, MapTileView[]>();
  for (const t of sheet?.tiles ?? []) {
    const key = `${t.row},${t.col}`;
    tilesAt.set(key, [...(tilesAt.get(key) ?? []), t]);
  }
  for (const c of cells) {
    const p = parseCellAddress(c.address);
    if (!p.ok) continue;
    const cls = classOf(brokenSet.has(c.address), inputSet.has(c.address), marked.has(c.address), c.kind === 'formula');
    expectedCounts[cls] += 1;
    const tiles = tilesAt.get(`${p.row - minRow},${p.column - minCol}`) ?? [];
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.cls).toBe(cls);
  }
  const got: Record<TileClass, number> = { broken: 0, input: 0, cannotTest: 0, testable: 0, typed: 0 };
  for (const t of sheet?.tiles ?? []) got[t.cls] += 1;
  expect(got).toEqual(expectedCounts);
}

const arbRules = (cols: number, rows: number): fc.Arbitrary<[RuleCase, RuleStatus | null][]> =>
  fc.array(fc.tuple(arbRuleCaseIn(cols, rows), arbStatus), { maxLength: 5 });

describe('Feature: guided-check-ui, Property 12: one tile and one class per non-empty cell; the ghost marks broken cells', () => {
  it('matches a classifier and per-class counts written in the test (sheets of up to 24 cells)', () => {
    fc.assert(
      fc.property(arbCellsIn(COLS, ROWS, 0, 24), arbRules(COLS, ROWS), (cells, rules) => verifyMap(cells, rules)),
      { numRuns: 200 },
    );
  });

  it('matches the classifier on sheets that reach the scale of the task (a 50 by 50 grid, over 1,200 cells)', () => {
    // 3,000 to 5,000 draws over 2,500 addresses leave about 1,700 to 2,150 distinct cells.
    fc.assert(
      fc.property(arbCellsIn(50, 50, 3000, 5000), arbRules(50, 50), (cells, rules) => {
        fc.pre(cells.length > 1200);
        verifyMap(cells, rules);
      }),
      { numRuns: 100 },
    );
  });

  it('matches the classifier on a fully populated 2,500 cell sheet with all five rule shapes', () => {
    const cells: CellModel[] = [];
    for (let r = 1; r <= 50; r += 1) {
      for (let c = 1; c <= 50; c += 1) {
        const a = addr(c, r);
        const k = (c + r) % 4;
        cells.push(
          k === 0
            ? { address: a, kind: 'constant', value: { type: 'number', value: 3 } }
            : k === 1
              ? { address: a, kind: 'formula', formula: 'formula:1' }
              : k === 2
                ? { address: a, kind: 'formula', formula: 'formulaMarked:1' }
                : { address: a, kind: 'formula', formula: 'array:1', arrayRange: `${a}:${addr(c + 1, r + 1)}` },
        );
      }
    }
    expect(cells).toHaveLength(2500);
    const rules: [RuleCase, RuleStatus | null][] = [0, 1, 2, 3, 4].map((kind): [RuleCase, RuleStatus | null] => [
      ruleCaseOf(kind, 'A3', 'A4', 'B2', 'D4'),
      'broken',
    ]);
    verifyMap(cells, rules);
  });
});

describe('Feature: guided-check-ui, Property 12 (fixed case): a valid Offsetting_Pair is read as input cells and a ghost', () => {
  it('classifies the base, refund and rebooking cells as input and the watched cell as broken', () => {
    const num = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'number', value: 1 } });
    const cells: CellModel[] = [
      num('A1'),
      num('B1'),
      num('C1'),
      { address: 'D1', kind: 'formula', formula: 'A1-B1+C1' },
    ];
    const rc = ruleCaseOf(3, 'A1', 'D1', 'B1', 'C1');
    expect(validateBinding(rc.spec, buildCellIndex(modelOf(cells))).ok).toBe(true);
    const model = modelOf(cells);
    const view = mapView(model, [], [entryOf(1, rc.spec, 'broken')], testableCount(model, []));
    const byCol = (col: number): TileClass | undefined => view.sheets[0]?.tiles.find((t) => t.row === 0 && t.col === col)?.cls;
    expect([byCol(0), byCol(1), byCol(2), byCol(3)]).toEqual(['input', 'input', 'input', 'broken']);
    verifyMap(cells, [[rc, 'broken']]);
  });
});

describe('Feature: guided-check-ui, Property 12 (fixed case): a valid Resort block is read as input cells', () => {
  it('classifies the two block cells as input and the watched cell as broken', () => {
    const cells: CellModel[] = [
      { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
      { address: 'A2', kind: 'constant', value: { type: 'number', value: 2 } },
      { address: 'C1', kind: 'formula', formula: 'SUM(A1:A2)' },
    ];
    const spec: RuleSpec = { kind: 'unchanged', pattern: 'resort', watched: at('C1'), sortBlock: { sheet: 'S', range: 'A1:A2' } };
    expect(validateBinding(spec, buildCellIndex(modelOf(cells))).ok).toBe(true);
    const model = modelOf(cells);
    const view = mapView(model, [], [entryOf(1, spec, 'broken')], testableCount(model, []));
    const byCell = (row: number, col: number): TileClass | undefined => view.sheets[0]?.tiles.find((t) => t.row === row && t.col === col)?.cls;
    expect([byCell(0, 0), byCell(1, 0), byCell(0, 2)]).toEqual(['input', 'input', 'broken']);
  });
});

// ---- Property 13 ----

const classRank: readonly TileClass[] = ['broken', 'input', 'cannotTest', 'testable', 'typed'];

interface Big {
  cells: CellModel[];
  rows: number;
  cols: number;
  watched: string;
}

function bigModel(positions: { col: number; row: number }[], watched: { col: number; row: number }): Big {
  const cells: CellModel[] = [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } }];
  const seen = new Set(['A1']);
  const w = addr(watched.col, watched.row);
  for (const p of [...positions, watched]) {
    const a = addr(p.col, p.row);
    if (seen.has(a)) continue;
    seen.add(a);
    cells.push(a === w ? { address: a, kind: 'formula', formula: 'A1' } : { address: a, kind: 'constant', value: { type: 'number', value: 2 } });
  }
  const parsed = cells.map((c) => parseCellAddress(c.address));
  const rows = Math.max(...parsed.map((p) => (p.ok ? p.row : 0)));
  const cols = Math.max(...parsed.map((p) => (p.ok ? p.column : 0)));
  return { cells, rows, cols, watched: w };
}

function check(big: Big, expectBlocks: boolean): void {
  const model = modelOf(big.cells.slice().sort((a, b) => {
    const pa = parseCellAddress(a.address);
    const pb = parseCellAddress(b.address);
    return pa.ok && pb.ok ? pa.row - pb.row || pa.column - pb.column : 0;
  }));
  const spec: RuleSpec = { kind: 'direction', input: { cell: at('A1'), probe }, watched: at(big.watched) };
  const entries = [entryOf(1, spec, 'broken')];
  const view = mapView(model, [], entries, testableCount(model, []));
  const sheet = view.sheets[0];
  if (sheet === undefined) throw new Error('no sheet');
  if (expectBlocks) expect(sheet.mode).toBe('blocks');
  const blockRows = Math.ceil(big.rows / Math.min(big.rows, 50));
  const blockCols = Math.ceil(big.cols / Math.min(big.cols, 50));
  expect(sheet.blockRows).toBe(blockRows);
  expect(sheet.blockCols).toBe(blockCols);
  expect(sheet.tiles.length).toBeLessThanOrEqual(TILE_LIMIT);
  const cellOf = (t: MapTileView): string => t.range ?? '';
  const expectedByBlock = new Map<string, TileClass>();
  for (const c of big.cells) {
    const p = parseCellAddress(c.address);
    if (!p.ok) continue;
    const key = `${Math.floor((p.row - 1) / blockRows)},${Math.floor((p.column - 1) / blockCols)}`;
    const cls: TileClass = c.address === big.watched ? 'broken' : c.address === 'A1' ? 'input' : 'typed';
    const have = expectedByBlock.get(key);
    if (have === undefined || classRank.indexOf(cls) < classRank.indexOf(have)) expectedByBlock.set(key, cls);
  }
  expect(sheet.tiles).toHaveLength(expectedByBlock.size);
  for (const t of sheet.tiles) expect(expectedByBlock.get(`${t.row},${t.col}`)).toBe(t.cls);
  const ghost = sheet.tiles.filter((t) => t.cls === 'broken');
  expect(ghost).toHaveLength(1);
  const wp = parseCellAddress(big.watched);
  if (!wp.ok) throw new Error('bad address');
  expect(ghost[0]).toMatchObject({ row: Math.floor((wp.row - 1) / blockRows), col: Math.floor((wp.column - 1) / blockCols), ruleId: 1 });
  expect(cellOf(ghost[0] ?? ({} as MapTileView))).toMatch(/^[A-Z]+\d+:[A-Z]+\d+$/);
  expect(view.broken.map((b) => b.label)).toEqual([`S!${big.watched}`]);
}

describe('Feature: guided-check-ui, Property 13: a large sheet is drawn as blocks that still hold the broken cell', () => {
  it('holds for sparse sheets of 2,501 to 200,000 cells in the used range', () => {
    const arbPos = fc.record({ col: fc.integer({ min: 1, max: 400 }), row: fc.integer({ min: 1, max: 500 }) });
    fc.assert(
      fc.property(fc.array(arbPos, { maxLength: 6 }), arbPos, (positions, watched) => {
        // The watched cell is a formula and the input is A1, so they are two cells.
        fc.pre(!(watched.col === 1 && watched.row === 1));
        const big = bigModel(positions, watched);
        fc.pre(big.rows * big.cols > TILE_LIMIT && big.rows * big.cols <= 200000);
        check(big, true);
      }),
      { numRuns: 200 },
    );
  });

  it.each([
    ['1 by 10,000, broken first', 'row', 2],
    ['1 by 10,000, broken in the middle', 'row', 5000],
    ['1 by 10,000, broken last', 'row', 10000],
    ['10,000 by 1, broken first', 'col', 2],
    ['10,000 by 1, broken in the middle', 'col', 5000],
    ['10,000 by 1, broken last', 'col', 10000],
  ] as const)('populated sheet %s', (_name, shape, position) => {
    const positions = Array.from({ length: 10000 }, (_, i) => (shape === 'row' ? { col: i + 1, row: 1 } : { col: 1, row: i + 1 }));
    const watched = shape === 'row' ? { col: position, row: 1 } : { col: 1, row: position };
    const big = bigModel(positions, watched);
    check(big, true);
    const model = modelOf(big.cells);
    const sheet = mapView(model, [], [], testableCount(model, [])).sheets[0];
    expect(sheet?.tiles.length).toBe(50);
    if (shape === 'row') expect([sheet?.blockRows, sheet?.blockCols]).toEqual([1, 200]);
    else expect([sheet?.blockRows, sheet?.blockCols]).toEqual([200, 1]);
  });
});
