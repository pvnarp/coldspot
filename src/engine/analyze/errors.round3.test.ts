import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { f, model, patching, sheet } from '../../testing/analysisFixtures';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeErrors } from './errors';
import { analyzeMarks } from './marks';

function errorCells(findings: readonly Finding[]): string[] {
  return findings.flatMap((x) => (x.kind === 'errorValue' ? [`${x.cell.sheet}!${x.cell.address}:${x.code}`] : []));
}

function runArmed(m: WorkbookModel, build: EngineBuilder, arm: () => void): Finding[] {
  const loaded = loadWorkbook(m, build);
  try {
    const { marks } = analyzeMarks(loaded, m);
    arm();
    return analyzeErrors(loaded, m, marks).findings;
  } finally {
    loaded.engine.destroy();
  }
}

describe('PR #29 review round 3, should fix: an ordinary sheetId throw in the error pass', () => {
  it('skips the sheet whose lookup threw and reports the errors of the other sheet', () => {
    const m = model([sheet('One', [f('A1', '1/0')]), sheet('Two', [f('A1', '1/0')])]);
    const state = { armed: false, thrown: false };
    const build = patching((engine) => ({
      sheetId: (name) => {
        if (state.armed && !state.thrown && name === 'One') {
          state.thrown = true;
          throw new Error('boom');
        }
        return engine.sheetId(name);
      },
    }));
    const findings = runArmed(m, build, () => {
      state.armed = true;
    });
    expect(state.thrown).toBe(true);
    expect(errorCells(findings)).toEqual(['Two!A1:#DIV/0!']);
  });
});

describe('PR #29 review round 3, should fix: the error pass goes on after one cell read throws', () => {
  it('reports the independent error that follows the cell whose read threw', () => {
    // B1 is the cell whose read throws. C1 and D1 are independent errors that come after it in
    // row order; an implementation that dropped the rest of the pass would lose both.
    const m = model([sheet('S', [f('A1', '1/0'), f('B1', '1/0'), f('C1', 'NA()'), f('D1', '1/0')])]);
    const state = { armed: false };
    const build = patching((engine) => ({
      cellValue: (address) => {
        if (state.armed && address.col === 1) throw new Error('boom');
        return engine.cellValue(address);
      },
    }));
    const findings = runArmed(m, build, () => {
      state.armed = true;
    });
    expect(errorCells(findings)).toEqual(['S!A1:#DIV/0!', 'S!C1:#N/A', 'S!D1:#DIV/0!']);
  });
});
