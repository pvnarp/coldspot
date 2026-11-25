import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { NetworkDisabledError } from '../../worker/lockdown';
import { column, f, model, patching, sheet, thrownBy } from '../../testing/analysisFixtures';
import { EngineFaultError } from '../cellResult';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeErrors } from './errors';
import { analyzeMarks } from './marks';

function run(m: WorkbookModel, build?: EngineBuilder): Finding[] {
  const loaded = loadWorkbook(m, build);
  try {
    const { marks } = analyzeMarks(loaded, m);
    return analyzeErrors(loaded, m, marks).findings;
  } finally {
    loaded.engine.destroy();
  }
}
function groups(findings: Finding[]): string[][] {
  return findings.flatMap((x) =>
    x.kind === 'circularReference' ? [x.cells.map((c) => c.cell.address)] : [],
  );
}
function errorCells(findings: Finding[]): string[] {
  return findings.flatMap((x) => (x.kind === 'errorValue' ? [`${x.cell.address}:${x.code}`] : []));
}

describe('PR #29 review round 2, blocking 1 (error pass)', () => {
  it('an unrelated #DIV/0! between two adjacent spills keeps its errorValue Finding', () => {
    const m = model([sheet('S', [f('A1', 'SEQUENCE(3)'), f('B1', 'SEQUENCE(1,2)'), f('B2', '1/0')])]);
    expect(errorCells(run(m))).toEqual(['B2:#DIV/0!']);
  });
});

describe('PR #29 review round 2, blocking 2', () => {
  it('a range over spill members keeps the cycle through the array formula', () => {
    const findings = run(
      model([
        sheet('S', [...column('A', [1, 2, 3]), f('B1', 'FILTER(A1:A3,A1:A3>C1)'), f('C1', 'SUM(B2:B3)')]),
      ]),
    );
    expect(groups(findings)).toEqual([['B1', 'C1']]);
    expect(errorCells(findings)).toEqual([]);
  });
});

describe('PR #29 review round 2, blocking 3', () => {
  it('a reference to a member of a horizontal spill next to another spill finds its own anchor', () => {
    const findings = run(
      model([
        sheet('S', [
          ...['H2', 'I2', 'J2'].map((address, i) => ({
            address,
            kind: 'constant' as const,
            value: { type: 'number' as const, value: i + 1 },
          })),
          f('B2', 'FILTER(H2:J2,H2:J2>F2)'),
          f('F2', 'D2'),
          f('C1', 'SEQUENCE(1,2)'),
        ]),
      ]),
    );
    expect(groups(findings)).toEqual([['B2', 'F2']]);
  });
});

describe('PR #29 review round 2, should fix: =#ERROR! (error pass)', () => {
  it('a readable formula that returns #ERROR! has its Finding, and a parse failure does not', () => {
    const findings = run(model([sheet('S', [f('A1', '#ERROR!'), f('B1', 'SUM(')])]));
    expect(errorCells(findings)).toEqual(['A1:#ERROR!']);
  });
});

describe('PR #29 review round 2, should fix: fault identity at the intended site', () => {
  const m = model([sheet('S', [f('A1', '1'), f('B1', '1/0')])]);
  // The fault is armed after the mark pass, so the first throwing read is the error pass's own.
  function armedAfterMarks(thrown: unknown): unknown {
    const state = { armed: false };
    const build = patching((engine) => ({
      cellValue: (address) => {
        if (state.armed && address.col === 1) throw thrown;
        return engine.cellValue(address);
      },
    }));
    const loaded = loadWorkbook(m, build);
    try {
      const { marks } = analyzeMarks(loaded, m);
      state.armed = true;
      return thrownBy(() => analyzeErrors(loaded, m, marks));
    } finally {
      loaded.engine.destroy();
    }
  }

  it('an EngineFaultError from a cell read in the error pass escapes as the same object', () => {
    const fault = new EngineFaultError('license');
    expect(armedAfterMarks(fault)).toBe(fault);
  });

  it('a NetworkDisabledError from a cell read in the error pass escapes as the same object', () => {
    const disabled = new NetworkDisabledError('fetch');
    expect(armedAfterMarks(disabled)).toBe(disabled);
  });

  it('an ordinary throw from that read skips the one cell and keeps the others', () => {
    expect(armedAfterMarks(new Error('boom'))).toBeUndefined();
  });
});
