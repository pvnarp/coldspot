import { describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { f, model, num, patching, sheet } from '../../testing/analysisFixtures';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder, LoadedWorkbook, SheetCellKinds } from '../loadWorkbook';
import { analyzeMarks, markKey } from './marks';
import type { MarkAnalysis } from './marks';

function marked(m: WorkbookModel, build?: EngineBuilder): MarkAnalysis {
  const loaded = loadWorkbook(m, build);
  try {
    return analyzeMarks(loaded, m);
  } finally {
    loaded.engine.destroy();
  }
}

describe('PR #29 review round 2, blocking 1 (marks)', () => {
  it('adjacent spills mark only their own members, and not an unrelated formula between them', () => {
    const m = model([sheet('S', [f('A1', 'SEQUENCE(3)'), f('B1', 'SEQUENCE(1,2)'), f('B2', '1/0')])]);
    const { marks } = marked(m);
    expect(marks.has(markKey('S', 'B2'))).toBe(false);
    expect(marks.has(markKey('S', 'A2'))).toBe(true);
    expect(marks.has(markKey('S', 'A3'))).toBe(true);
    expect(marks.has(markKey('S', 'C1'))).toBe(true);
    expect(marks.has(markKey('S', 'C2'))).toBe(false);
    expect(marks.has(markKey('S', 'A4'))).toBe(false);
  });
});

describe('PR #29 review round 2, should fix: copied legacy array formulas', () => {
  it('reads the engine once per listed cell, not once per annotation below it', () => {
    const rows = 600;
    const cells: CellModel[] = [];
    for (let i = 1; i <= rows; i += 1) {
      cells.push(num(`B${i}`, i));
      cells.push({ address: `A${i}`, kind: 'formula', formula: `B${i}*2`, arrayRange: `A${i}:A${i}` });
    }
    const m = model([sheet('S', cells)]);
    const calls = { cellKind: 0, arrayExtent: 0, isArrayCell: 0, kindsGet: 0 };
    const build = patching((engine) => ({
      arrayExtent: (address) => {
        calls.arrayExtent += 1;
        return engine.arrayExtent(address);
      },
      isArrayCell: (address) => {
        calls.isArrayCell += 1;
        return engine.isArrayCell(address);
      },
    }));
    const loaded = loadWorkbook(m, build);
    // The old probe crossed each annotation below an anchor by a lookup in `cellKinds`.
    class CountingKinds extends Map<string, SheetCellKinds> {
      override get(key: string): SheetCellKinds | undefined {
        calls.kindsGet += 1;
        return super.get(key);
      }
    }
    const counted: LoadedWorkbook = {
      ...loaded,
      cellKinds: new CountingKinds(loaded.cellKinds),
      cellKind: (s, a) => {
        calls.cellKind += 1;
        return loaded.cellKind(s, a);
      },
    };
    try {
      const { marks } = analyzeMarks(counted, m);
      expect(marks.has(markKey('S', 'A1'))).toBe(true);
      // The old probe walked every annotation below each anchor: about rows * rows / 2 reads.
      const total = calls.cellKind + calls.arrayExtent + calls.isArrayCell + calls.kindsGet;
      expect(total).toBeLessThanOrEqual(10 * rows);
    } finally {
      loaded.engine.destroy();
    }
  }, 120000);
});

describe('PR #29 review round 2, should fix: MarkTable.get with any accepted address form', () => {
  const m = model([
    sheet('S', [
      { address: 'A1', kind: 'formula', formula: 'C5:E6', arrayRange: 'A1:C2' },
      f('B2', 'NOW()'),
    ]),
  ]);

  it('returns every reason of B2 for the canonical key and for a dollar and lower case spelling', () => {
    const { marks } = marked(m);
    const canonical = marks.get(markKey('S', 'B2'));
    expect((canonical ?? []).map((r) => r.type)).toEqual(['arrayFormula', 'volatile']);
    expect(marks.get('S!$b$2')).toEqual(canonical);
    expect(marks.get('S!b2')).toEqual(canonical);
    expect(marks.has('S!$B$2')).toBe(true);
  });

  it('keeps the box answer for a box cell that has no entry of its own, in any spelling', () => {
    const { marks } = marked(m);
    expect(marks.get('S!$c$1')).toEqual([{ type: 'arrayFormula' }]);
    expect(marks.get('S!D1')).toBeUndefined();
  });
});

describe('PR #29 review round 2, should fix: =#ERROR! is a readable formula', () => {
  it('a formula that is the error literal is not unparsable, and a real parse failure still is', () => {
    const { marks } = marked(
      model([sheet('S', [f('A1', '#ERROR!'), f('B1', 'SUM('), f('C1', 'Table1[Amount]'), f('D1', 'A1+1')])]),
    );
    expect(marks.get(markKey('S', 'A1'))).toBeUndefined();
    expect((marks.get(markKey('S', 'B1')) ?? []).map((r) => r.type)).toEqual(['unparsable']);
    expect((marks.get(markKey('S', 'C1')) ?? []).map((r) => r.type)).toEqual(['unparsable']);
    expect(marks.get(markKey('S', 'D1'))).toBeUndefined();
  });
});

describe('PR #29 review round 2, should fix: graph read failures stay local to one root', () => {
  const m = model([sheet('S', [f('A1', 'NOW()'), f('B1', 'A1+1'), f('C1', 'SUM(A1:A2)')])]);
  const upstreamA1 = [{ type: 'upstream', upstream: { sheet: 'S', address: 'A1' } }];

  it('a failed range read keeps the direct dependents already found for the same root', () => {
    const build = patching((engine) => ({
      dependents: (node) => {
        if (node.kind === 'range') throw new Error('boom');
        return engine.dependents(node);
      },
    }));
    expect(marked(m, build).marks.get(markKey('S', 'B1'))).toEqual(upstreamA1);
  });

  it('an ordinary throw from the sheet lookup of one dependents read does not abort the analysis', () => {
    const state = { armed: false, calls: 0, throwAt: Number.POSITIVE_INFINITY };
    const build = patching((engine) => ({
      sheetId: (name) => {
        if (state.armed) {
          state.calls += 1;
          if (state.calls === state.throwAt) throw new Error('boom');
        }
        return engine.sheetId(name);
      },
    }));
    const dry = loadWorkbook(m, build);
    try {
      state.armed = true;
      analyzeMarks(dry, m);
    } finally {
      dry.engine.destroy();
    }
    state.armed = false;
    state.throwAt = state.calls;
    state.calls = 0;
    const loaded = loadWorkbook(m, build);
    try {
      state.armed = true;
      const { marks } = analyzeMarks(loaded, m);
      expect(marks.get(markKey('S', 'B1'))).toEqual(upstreamA1);
    } finally {
      loaded.engine.destroy();
    }
  });
});
