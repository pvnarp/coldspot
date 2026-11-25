import { describe, expect, it, vi } from 'vitest';
import { f, model, sheet } from '../../testing/analysisFixtures';
import { loadWorkbook } from '../loadWorkbook';
import { analyzeErrors } from './errors';
import { analyzeMarks } from './marks';

// `findCycles` lists groups and members in the order of its input, so with the real function the
// analyzer's own sorts change nothing. This file replaces it with one that returns the groups and
// their members in reverse, so the order the test sees comes from the analyzer alone.
vi.mock('../graph/cycles', async (importOriginal) => {
  const real = await importOriginal<typeof import('../graph/cycles')>();
  return {
    ...real,
    findCycles: (nodes: readonly string[], edges: Parameters<typeof real.findCycles>[1]): string[][] =>
      real
        .findCycles(nodes, edges)
        .map((group) => [...group].reverse())
        .reverse(),
  };
});

describe('PR #29 review round 1, should fix: three test assertions (cycle order)', () => {
  it('lists the members of a group and the groups in tab, row and column order whatever findCycles returns', () => {
    const m = model([
      sheet('Second', [f('A1', 'B1'), f('B1', 'A1')]),
      sheet('First', [f('C3', 'D3'), f('D3', 'C3'), f('A9', 'A9')]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      const { marks } = analyzeMarks(loaded, m);
      const groups = analyzeErrors(loaded, m, marks).findings.flatMap((x) =>
        x.kind === 'circularReference' ? [x.cells.map((c) => `${c.cell.sheet}!${c.cell.address}`)] : [],
      );
      expect(groups).toEqual([['Second!A1', 'Second!B1'], ['First!C3', 'First!D3'], ['First!A9']]);
    } finally {
      loaded.engine.destroy();
    }
  });
});
