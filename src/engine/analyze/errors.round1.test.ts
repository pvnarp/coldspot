import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import { NetworkDisabledError } from '../../worker/lockdown';
import { column, f, model, num, patching, sheet, thrownBy } from '../../testing/analysisFixtures';
import { EngineFaultError } from '../cellResult';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeErrors } from './errors';
import { analyzeMarks } from './marks';
import type { WorkbookModel } from '../../model/workbook';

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

describe('PR #29 review round 1, blocking 2', () => {
  it('a reference to a spill member does not hide a cycle through the array formula', () => {
    const findings = run(
      model([
        sheet('S', [...column('A', [1, 2, 3]), f('B1', 'FILTER(A1:A3,A1:A3>C1)'), f('C1', 'B2')]),
      ]),
    );
    expect(groups(findings)).toEqual([['B1', 'C1']]);
    const group = findings.find((x) => x.kind === 'circularReference');
    expect(group?.kind === 'circularReference' ? group.cells.map((c) => c.formula) : []).toEqual([
      'FILTER(A1:A3,A1:A3>C1)',
      'B2',
    ]);
    expect(findings.filter((x) => x.kind === 'errorValue')).toEqual([]);
  });
});

describe('PR #29 review round 1, blocking 6 (cycle traversal)', () => {
  const cells = [f('A1', 'A1'), f('B1', '1/0')];

  it('an ordinary throw from precedents leaves the other cells analyzed', () => {
    const build = patching(() => ({
      precedents: () => {
        throw new Error('boom');
      },
    }));
    const findings = run(model([sheet('S', cells)]), build);
    const errorCells = findings.flatMap((x) => (x.kind === 'errorValue' ? [x.cell.address] : []));
    expect(errorCells).toContain('B1');
  });

  it('an EngineFaultError from precedents escapes as the same object', () => {
    const fault = new EngineFaultError('license');
    const build = patching(() => ({
      precedents: () => {
        throw fault;
      },
    }));
    expect(thrownBy(() => run(model([sheet('S', cells)]), build))).toBe(fault);
  });

  it('a NetworkDisabledError from precedents escapes as the same object', () => {
    const disabled = new NetworkDisabledError('fetch');
    const build = patching(() => ({
      precedents: () => {
        throw disabled;
      },
    }));
    expect(thrownBy(() => run(model([sheet('S', cells)]), build))).toBe(disabled);
  });
});

describe('PR #29 review round 1, should fix: three test assertions (healthy cell and fault identity)', () => {
  it('loads every other cell when a cycle exists, and the healthy cell holds its value', () => {
    const m = model([sheet('S', [f('A1', 'B1'), f('B1', 'A1'), num('C1', 2), f('C2', 'C1*2')])]);
    const loaded = loadWorkbook(m);
    try {
      const id = loaded.engine.sheetId('S') ?? 0;
      expect(loaded.engine.cellValue({ sheet: id, row: 1, col: 2 })).toBe(4);
      const { marks } = analyzeMarks(loaded, m);
      expect(groups(analyzeErrors(loaded, m, marks).findings)).toEqual([['A1', 'B1']]);
      expect(loaded.engine.cellValue({ sheet: id, row: 1, col: 2 })).toBe(4);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('an EngineFaultError from a cell read in the error pass escapes as the same object', () => {
    const fault = new EngineFaultError('license');
    const build = patching((engine) => ({
      cellValue: (address) => {
        if (address.col === 1) throw fault;
        return engine.cellValue(address);
      },
    }));
    const m = model([sheet('S', [f('A1', '1'), f('B1', '1/0')])]);
    expect(thrownBy(() => run(m, build))).toBe(fault);
  });

  it('a NetworkDisabledError from a cell read in the error pass escapes as the same object', () => {
    const disabled = new NetworkDisabledError('fetch');
    const build = patching((engine) => ({
      cellValue: (address) => {
        if (address.col === 1) throw disabled;
        return engine.cellValue(address);
      },
    }));
    const m = model([sheet('S', [f('A1', '1'), f('B1', '1/0')])]);
    expect(thrownBy(() => run(m, build))).toBe(disabled);
  });
});
