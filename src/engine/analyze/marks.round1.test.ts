import { describe, expect, it } from 'vitest';
import { f, model, num, patching, sheet } from '../../testing/analysisFixtures';
import type { CellModel } from '../../model/workbook';
import { loadWorkbook } from '../loadWorkbook';
import { analyzeMarks, markKey } from './marks';

describe('PR #29 review round 1, blocking 1', () => {
  it('a readable formula that reads an unparsable cell gets the upstream reason only', () => {
    const m = model([
      sheet('Data', [f('A1', 'Table1[Amount]')]),
      sheet('Summary', [f('B1', 'Data!A1'), f('C1', 'B1+1')]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      const { marks, findings } = analyzeMarks(loaded, m);
      const origin = { type: 'upstream', upstream: { sheet: 'Data', address: 'A1' } };
      expect((marks.get(markKey('Data', 'A1')) ?? []).map((r) => r.type)).toEqual(['unparsable']);
      expect(marks.get(markKey('Summary', 'B1'))).toEqual([origin]);
      // C1 names Data!A1 as its source, not B1, so B1 is not an own mark.
      expect(marks.get(markKey('Summary', 'C1'))).toEqual([origin]);
      expect(findings.filter((x) => x.kind === 'cannotTest' && x.cell.sheet === 'Summary')).toHaveLength(2);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 1, should fix: sparse workbook (boxes with listed cells and dependents)', () => {
  const anchor: CellModel = { address: 'A1', kind: 'formula', formula: 'C5:E6', arrayRange: 'A1:C2' };
  const m = model([
    sheet('S', [
      anchor,
      f('B2', 'NOW()'),
      f('D1', 'NOW()'),
      f('A3', 'NOW()'),
      f('E1', 'B1+1'),
      f('E2', 'SUM(A1:C2)'),
    ]),
  ]);

  it('writes the Findings of box cells and listed cells in one row-major order', () => {
    const loaded = loadWorkbook(m);
    try {
      const { findings } = analyzeMarks(loaded, m);
      expect(
        findings.flatMap((x) => (x.kind === 'cannotTest' ? [`${x.cell.address}:${x.reason.type}`] : [])),
      ).toEqual([
        'A1:arrayFormula',
        'B1:arrayFormula',
        'C1:arrayFormula',
        'D1:volatile',
        'E1:upstream',
        'A2:arrayFormula',
        'B2:arrayFormula',
        'B2:volatile',
        'C2:arrayFormula',
        'E2:upstream',
        'A3:volatile',
      ]);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('attributes a reader of one box cell to that cell and a reader of the whole box to its first cell', () => {
    const loaded = loadWorkbook(m);
    try {
      const { marks } = analyzeMarks(loaded, m);
      expect(marks.get(markKey('S', 'E1'))).toEqual([
        { type: 'upstream', upstream: { sheet: 'S', address: 'B1' } },
      ]);
      expect(marks.get(markKey('S', 'E2'))).toEqual([
        { type: 'upstream', upstream: { sheet: 'S', address: 'A1' } },
      ]);
      expect(marks.get(markKey('S', 'C1'))).toEqual([{ type: 'arrayFormula' }]);
      expect(marks.has(markKey('S', 'D2'))).toBe(false);
      // Six box cells, D1, A3, E1 and E2.
      expect(marks.size).toBe(10);
      expect([...marks.keys()].sort()).toEqual(
        ['A1', 'A2', 'A3', 'B1', 'B2', 'C1', 'C2', 'D1', 'E1', 'E2'].map((a) => markKey('S', a)).sort(),
      );
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 1, should fix: sparse workbook', () => {
  const ARRAY_MESSAGE =
    'This cell is part of an array formula, which Coldspot does not test, so it cannot be tested.';
  function boxModel(rows: number): ReturnType<typeof model> {
    const anchor: CellModel = {
      address: 'A1',
      kind: 'formula',
      formula: 'C1:D2',
      arrayRange: `A1:B${rows}`,
    };
    return model([sheet('S', [anchor, num('E1', 1)])]);
  }

  it('does not query the engine once per covered cell, and still gives every cell its Finding', () => {
    const rows = 100000;
    const calls = { dependents: 0, precedents: 0, isArrayCell: 0 };
    const build = patching((engine) => ({
      dependents: (node) => {
        calls.dependents += 1;
        return engine.dependents(node);
      },
      precedents: (node) => {
        calls.precedents += 1;
        return engine.precedents(node);
      },
      isArrayCell: (address) => {
        calls.isArrayCell += 1;
        return engine.isArrayCell(address);
      },
    }));
    const m = boxModel(rows);
    const loaded = loadWorkbook(m, build);
    try {
      const { marks, findings } = analyzeMarks(loaded, m);
      expect(findings).toHaveLength(2 * rows);
      expect(findings[0]).toMatchObject({ cell: { sheet: 'S', address: 'A1' }, message: ARRAY_MESSAGE });
      expect(findings[1]).toMatchObject({ cell: { sheet: 'S', address: 'B1' }, formula: '' });
      expect(findings[2]).toMatchObject({ cell: { sheet: 'S', address: 'A2' } });
      expect(findings[2 * rows - 1]).toMatchObject({ cell: { sheet: 'S', address: `B${rows}` } });
      expect(marks.get(markKey('S', 'B50000'))).toEqual([{ type: 'arrayFormula' }]);
      expect(marks.has(markKey('S', 'C1'))).toBe(false);
      expect(marks.has(markKey('S', `A${rows + 1}`))).toBe(false);
      // Work is proportional to the listed cells and the boxes, not to the 200000 covered cells.
      expect(calls.dependents).toBeLessThanOrEqual(10);
      expect(calls.precedents).toBeLessThanOrEqual(10);
      expect(calls.isArrayCell).toBeLessThanOrEqual(50);
    } finally {
      loaded.engine.destroy();
    }
  }, 120000);
});
