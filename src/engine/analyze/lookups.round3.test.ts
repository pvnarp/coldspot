import { describe, expect, it } from 'vitest';
import type { CannotTestReason, Finding } from '../../model/findings';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { column, f, model, patching, sheet } from '../../testing/analysisFixtures';
import { analyze } from '../analyze';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeLookups } from './lookups';
import type { LookupStats } from './lookups';
import { analyzeMarks, markKey } from './marks';

function warnedCells(findings: readonly Finding[]): string[] {
  return findings.flatMap((x) => (x.kind === 'lookupWarning' ? [x.cell.address] : []));
}

describe('PR #29 review round 3, should fix: one range with verdicts of both orders', () => {
  it('holds no more than one matrix while the same growing prefixes are judged in both orders', () => {
    const rows = 400;
    const keys = Array.from({ length: rows }, (_, i) => i + 1);
    const cells: CellModel[] = [
      ...column('A', keys),
      // Two vertically stacked blocks over the same prefixes: ascending mode in the first, descending
      // mode in the second. Each prefix has two verdicts, and the second is not reached until the
      // whole first block has been judged.
      ...keys.map((i) => f(`B${i}`, `MATCH(2,$A$1:A${i},1)`)),
      ...keys.map((i) => f(`B${rows + i}`, `MATCH(2,$A$1:A${i},-1)`)),
    ];
    const m = model([sheet('S', cells)]);
    const loaded = loadWorkbook(m);
    const stats: LookupStats = { retainedMatrices: Number.NaN, peakRetainedMatrices: Number.NaN };
    try {
      const { findings } = analyzeLookups(loaded, m, undefined, stats);
      // Ascending keys are sorted ascending (no warning in the first block) and not descending (a
      // warning in the second, from its second row on: a prefix of one key is sorted both ways).
      expect(warnedCells(findings)).toEqual(keys.slice(1).map((i) => `B${rows + i}`));
      expect(stats.peakRetainedMatrices).toBeLessThanOrEqual(1);
      expect(stats.retainedMatrices).toBe(0);
    } finally {
      loaded.engine.destroy();
    }
  }, 60000);
});

describe('PR #29 review round 3, should fix: a one-time throw while evaluating a mode', () => {
  const m = model([
    sheet('S', [
      ...column('A', [3, 1, 2]),
      f('C1', 'MATCH(2,$A$1:$A$3,1)'),
      f('C2', 'MATCH(2,$A$1:$A$3,1)'),
      f('C3', 'MATCH(2,$A$1:$A$3,1)'),
    ]),
  ]);

  it('skips only the call whose evaluation threw; later calls with the same mode are judged', () => {
    const state = { thrown: 0 };
    const build = patching((engine) => ({
      calculateFormula: (formula, sheetId) => {
        if (formula === '=1' && state.thrown === 0) {
          state.thrown += 1;
          throw new Error('boom');
        }
        return engine.calculateFormula(formula, sheetId);
      },
    }));
    const loaded = loadWorkbook(m, build);
    try {
      expect(warnedCells(analyzeLookups(loaded, m).findings)).toEqual(['C2', 'C3']);
      expect(state.thrown).toBe(1);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('a throw in the mark pass does not make the lookup pass skip the same mode', () => {
    const state = { thrown: 0 };
    const build: EngineBuilder = patching((engine) => ({
      calculateFormula: (formula, sheetId) => {
        if (formula === '=1' && state.thrown === 0) {
          state.thrown += 1;
          throw new Error('boom');
        }
        return engine.calculateFormula(formula, sheetId);
      },
    }));
    const loaded = loadWorkbook(m, build);
    try {
      // `analyze` shares one evaluator between the two passes. The mark pass meets the throw
      // first; the lookup pass then reads the mode again and judges all three calls.
      expect(warnedCells(analyze(loaded, m).findings)).toEqual(['C1', 'C2', 'C3']);
      expect(state.thrown).toBe(1);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 3, should fix: a volatile MATCH mode and the empty-text mark', () => {
  // The engine would draw "" for every copy: the mark analysis must not share one draw across the
  // copies, so a volatile mode is not read for the mark (owner decision 2026-11-25, "Volatile
  // lookup arguments").
  const forcedEmptyText: EngineBuilder = patching((engine) => ({
    calculateFormula: (formula, sheetId) =>
      formula.includes('RAND') ? '' : engine.calculateFormula(formula, sheetId),
  }));
  const build = (mode: string): WorkbookModel =>
    model([
      sheet('S', [
        ...column('A', [3, 1, 2]),
        f('C1', `MATCH(2,$A$1:$A$3,${mode})`),
        f('C2', `MATCH(2,$A$1:$A$3,${mode})`),
      ]),
    ]);
  const typesAt = (m: WorkbookModel, address: string, b?: EngineBuilder): string[] => {
    const loaded = loadWorkbook(m, b);
    try {
      const reasons: readonly CannotTestReason[] =
        analyzeMarks(loaded, m).marks.get(markKey('S', address)) ?? [];
      return reasons.map((r) => r.type);
    } finally {
      loaded.engine.destroy();
    }
  };

  it('gives no matchEmptyText reason to any copy when the mode holds a volatile call', () => {
    const m = build('IF(RAND()<0.5,"",0)');
    expect(typesAt(m, 'C1', forcedEmptyText)).toEqual(['volatile']);
    expect(typesAt(m, 'C2', forcedEmptyText)).toEqual(['volatile']);
  });

  it('control: a mode that is plain empty text still gives the reason to every copy', () => {
    const m = build('IF(1<2,"",0)');
    expect(typesAt(m, 'C1')).toEqual(['matchEmptyText']);
    expect(typesAt(m, 'C2')).toEqual(['matchEmptyText']);
  });
});
