import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { column, f, model, num, patching, sheet } from '../../testing/analysisFixtures';
import type { EngineNode } from '../hyperformulaAdapter';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeErrors } from './errors';
import type { ErrorStats } from './errors';
import { analyzeMarks } from './marks';

function run(m: WorkbookModel, build?: EngineBuilder, arm?: () => void): Finding[] {
  const loaded = loadWorkbook(m, build);
  try {
    const { marks } = analyzeMarks(loaded, m);
    arm?.();
    return analyzeErrors(loaded, m, marks).findings;
  } finally {
    loaded.engine.destroy();
  }
}

function circles(findings: readonly Finding[]): string[][] {
  return findings.flatMap((x) =>
    x.kind === 'circularReference' ? [x.cells.map((c) => `${c.cell.sheet}!${c.cell.address}`)] : [],
  );
}

describe('PR #29 review round 4, blocking 1: a FILTER cell that only depends on a cycle', () => {
  it('names only C1, whose own formula refers back to itself', () => {
    // B10:B11 lies outside the members mapped for B1. The engine keeps the predicted height
    // Infinity for the errored FILTER, so a raw extent would make C1 read "B1".
    const m = model([
      sheet('S', [
        ...column('A', [1, 2, 3]),
        f('B1', 'FILTER(A:A,A:A>99,C1)'),
        f('C1', 'SUM(B10:B11,C1)'),
      ]),
    ]);
    expect(circles(run(m))).toEqual([['S!C1']]);
  }, 20000);
});

describe('should fix: a failed name read keeps the cycle edge already found', () => {
  it('reports the self-cycle of A1 when the read of the name Rate throws', () => {
    const m = model([sheet('S', [f('A1', 'A1+Rate')])], [{ name: 'Rate', scope: null, reference: '1' }]);
    const state = { armed: false, thrown: false };
    const build = patching((engine) => ({
      precedents: (node) => {
        if (state.armed && node.kind === 'cell' && node.sheet < 0) {
          state.thrown = true;
          throw new Error('boom');
        }
        return engine.precedents(node);
      },
    }));
    const findings = run(m, build, () => {
      state.armed = true;
    });
    expect(state.thrown).toBe(true);
    expect(circles(findings)).toEqual([['S!A1']]);
    expect(findings.some((x) => x.kind === 'errorValue')).toBe(false);
  });
});

describe('should fix: one circular input shared by many report formulas', () => {
  it('scans a repeated range once, not once for each copy', () => {
    const copies = 1500;
    const report = [];
    for (let i = 1; i <= copies; i += 1) report.push(f(`B${i}`, `${i}/SUM(Data!$A$1:$A$2)`));
    const m = model([sheet('Data', [f('A1', 'A1'), num('A2', 1)]), sheet('Report', report)]);
    const state = { armed: false, starts: 0 };
    const build = patching((engine) => ({
      precedents: (node): EngineNode[] =>
        engine.precedents(node).map((next): EngineNode => {
          if (!state.armed || next.kind !== 'range') return next;
          // Every read of `start` is one step of a test against one candidate cell.
          const end = next.end;
          const start = next.start;
          return {
            kind: 'range',
            end,
            get start() {
              state.starts += 1;
              return start;
            },
          };
        }),
    }));
    const findings = run(m, build, () => {
      state.armed = true;
    });
    // Only Data!A1 refers back to itself. The report formulas show #CYCLE! but are not in a cycle,
    // so there is one group (task 16.2).
    expect(circles(findings)).toEqual([['Data!A1']]);
    // The scan tested every candidate for each copy: copies * copies steps (2.25 million here).
    expect(state.starts).toBeLessThanOrEqual(100 * copies);
  }, 120000);
});

describe('PR #30 review round 1, should fix 9: a circular input beside a different range in each copy', () => {
  it('tests a range only against the cycle cells of its own sheet', () => {
    const copies = 1500;
    const report = [];
    for (let i = 1; i <= copies; i += 1) report.push(f(`B${i}`, `Data!$A$1+SUM(Data!B${i}:C${i})`));
    const m = model([sheet('Data', [f('A1', 'A1'), num('A2', 1)]), sheet('Report', report)]);
    const state = { armed: false, starts: 0 };
    const build = patching((engine) => ({
      precedents: (node): EngineNode[] =>
        engine.precedents(node).map((next): EngineNode => {
          if (!state.armed || next.kind !== 'range') return next;
          // Every read of `start` is one step of a test against one candidate cell.
          const end = next.end;
          const start = next.start;
          return {
            kind: 'range',
            end,
            get start() {
              state.starts += 1;
              return start;
            },
          };
        }),
    }));
    const findings = run(m, build, () => {
      state.armed = true;
    });
    // Only Data!A1 refers back to itself. The report formulas show #CYCLE! but are not in a cycle,
    // so there is one group (task 16.2).
    expect(circles(findings)).toEqual([['Data!A1']]);
    // Every report cell shows #CYCLE! and each reads its own range on Data, so a scan of every
    // candidate for each distinct range makes copies * copies steps (2.25 million here).
    expect(state.starts).toBeLessThanOrEqual(100 * copies);
  }, 120000);
});

describe('PR #30 review round 2, should fix 9: copied formulas on the sheet of the circular cell', () => {
  it('tests a range only against the cycle cells it can overlap', () => {
    const copies = 1500;
    const cells = [f('A1', 'A1')];
    for (let i = 1; i <= copies; i += 1) cells.push(f(`D${i}`, `$A$1+SUM(B${i}:C${i})`));
    const m = model([sheet('Data', cells)]);
    const state = { armed: false, starts: 0 };
    const build = patching((engine) => ({
      precedents: (node): EngineNode[] =>
        engine.precedents(node).map((next): EngineNode => {
          if (!state.armed || next.kind !== 'range') return next;
          const end = next.end;
          const start = next.start;
          return {
            kind: 'range',
            end,
            get start() {
              state.starts += 1;
              return start;
            },
          };
        }),
    }));
    const findings = run(m, build, () => {
      state.armed = true;
    });
    expect(circles(findings)).toEqual([['Data!A1']]);
    // Every D cell shows #CYCLE! and reads a range on the same sheet that holds no cycle cell, so
    // a scan of every candidate of the sheet for each distinct range makes copies * copies steps.
    expect(state.starts).toBeLessThanOrEqual(100 * copies);
  }, 120000);
});

describe('PR #30 review round 3, should fix 6: count the cycle cells compared, not the range reads', () => {
  it('compares each range with the cycle cells it can overlap only', () => {
    const copies = 1500;
    const cells = [f('A1', 'A1')];
    for (let i = 1; i <= copies; i += 1) cells.push(f(`D${i}`, `$A$1+SUM(B${i}:C${i})`));
    const m = model([sheet('Data', cells)]);
    const loaded = loadWorkbook(m);
    try {
      const { marks } = analyzeMarks(loaded, m);
      const stats: ErrorStats = { cycleProbes: 0 };
      expect(circles(analyzeErrors(loaded, m, marks, stats).findings)).toEqual([['Data!A1']]);
      // A scan of every cycle cell for each distinct range compares copies * copies boxes.
      expect(stats.cycleProbes).toBeGreaterThan(0);
      expect(stats.cycleProbes).toBeLessThanOrEqual(100 * copies);
    } finally {
      loaded.engine.destroy();
    }
  }, 120000);
});
