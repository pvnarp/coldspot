import { describe, expect, it } from 'vitest';
import type { Finding } from '../model/findings';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { NetworkDisabledError } from '../worker/lockdown';
import { f, model, num, patching, sheet, thrownBy, column } from '../testing/analysisFixtures';
import { analyze } from './analyze';
import type { AnalysisResult } from './analyze';
import { EngineFaultError } from './cellResult';
import { loadWorkbook } from './loadWorkbook';
import type { EngineBuilder } from './loadWorkbook';

function run(m: WorkbookModel, build?: EngineBuilder): AnalysisResult {
  const loaded = loadWorkbook(m, build);
  try {
    return analyze(loaded, m);
  } finally {
    loaded.engine.destroy();
  }
}
function brief(findings: Finding[]): string[] {
  return findings.map((x) => {
    switch (x.kind) {
      case 'cannotTest':
        return `cannotTest ${x.cell.sheet}!${x.cell.address} ${x.reason.type}`;
      case 'lookupWarning':
      case 'errorValue':
        return `${x.kind} ${x.cell.sheet}!${x.cell.address}`;
      case 'circularReference':
        return `circularReference ${x.cells.map((c) => `${c.cell.sheet}!${c.cell.address}`).join(',')}`;
      case 'nameConflict':
        return `nameConflict ${x.name} ${x.scope ?? '(workbook)'}`;
      case 'outOfScope':
        return `outOfScope ${x.feature}`;
    }
  });
}

describe('PR #29 review round 1, blocking 7', () => {
  it('lists name conflicts in the tab order of the sheet they are scoped to, not in definition order', () => {
    const m = model(
      [sheet('Ops', [num('A1', 1)]), sheet('Data', [num('A1', 1)])],
      [
        { name: 'FALSE', scope: 'Data', reference: '1' },
        { name: 'TRUE', scope: 'Ops', reference: '0' },
      ],
    );
    expect(brief(run(m).findings)).toEqual(['nameConflict TRUE Ops', 'nameConflict FALSE Data']);
  });
});

describe('PR #29 review round 1, blocking 6 (spill discovery and propagation)', () => {
  const spill = [...column('C', [1, 2, 3]), f('A1', 'FILTER(C1:C3,C1:C3>0)'), f('E1', '1/0')];
  const spillExpected = [
    'cannotTest S!A1 arrayFormula',
    'cannotTest S!A2 arrayFormula',
    'cannotTest S!A3 arrayFormula',
    'errorValue S!E1',
  ];
  // E1 is a listed formula cell, so the mark pass reads its array extent (the spill discovery).
  const probeThrows = (error: unknown): EngineBuilder =>
    patching((engine) => ({
      arrayExtent: (address) => {
        if (address.row === 0 && address.col === 4) throw error;
        return engine.arrayExtent(address);
      },
    }));
  const volatile = [f('A1', 'NOW()'), f('B1', 'A1+1'), f('C1', '1/0')];
  const dependentsThrow = (error: unknown): EngineBuilder =>
    patching(() => ({
      dependents: () => {
        throw error;
      },
    }));

  it('an ordinary throw while probing for spill cells leaves the other cells analyzed', () => {
    expect(brief(run(model([sheet('S', spill)]), probeThrows(new Error('boom'))).findings)).toEqual(
      spillExpected,
    );
  });

  it('an EngineFaultError while probing for spill cells escapes as the same object', () => {
    const fault = new EngineFaultError('license');
    expect(thrownBy(() => run(model([sheet('S', spill)]), probeThrows(fault)))).toBe(fault);
  });

  it('a NetworkDisabledError while probing for spill cells escapes as the same object', () => {
    const disabled = new NetworkDisabledError('fetch');
    expect(thrownBy(() => run(model([sheet('S', spill)]), probeThrows(disabled)))).toBe(disabled);
  });

  it('an ordinary throw while propagating marks leaves the other cells analyzed', () => {
    const result = run(model([sheet('S', volatile)]), dependentsThrow(new Error('boom')));
    expect(brief(result.findings)).toEqual(['cannotTest S!A1 volatile', 'errorValue S!C1']);
  });

  it('an EngineFaultError while propagating marks escapes as the same object', () => {
    const fault = new EngineFaultError('license');
    expect(thrownBy(() => run(model([sheet('S', volatile)]), dependentsThrow(fault)))).toBe(fault);
  });

  it('a NetworkDisabledError while propagating marks escapes as the same object', () => {
    const disabled = new NetworkDisabledError('fetch');
    expect(thrownBy(() => run(model([sheet('S', volatile)]), dependentsThrow(disabled)))).toBe(disabled);
  });

  it('an ordinary throw from precedents while inspecting a self-reference still returns the other Findings', () => {
    const build = patching(() => ({
      precedents: () => {
        throw new Error('boom');
      },
    }));
    const found = brief(run(model([sheet('S', [f('A1', 'A1'), f('B1', '1/0')])]), build).findings);
    expect(found).toContain('errorValue S!B1');
  });
});

describe('PR #29 review round 1, should fix: sparse workbook (the two-cell model of the review)', () => {
  it('opens a two-cell workbook with the annotation A1:B1048576 and gives every Finding of 9.8 without a query per cell', () => {
    const anchor: CellModel = {
      address: 'A1',
      kind: 'formula',
      formula: 'C1:D2',
      arrayRange: 'A1:B1048576',
    };
    const m = model([sheet('S', [anchor, num('E1', 1)])]);
    const calls = { dependents: 0, isArrayCell: 0 };
    const build = patching((engine) => ({
      dependents: (node) => {
        calls.dependents += 1;
        return engine.dependents(node);
      },
      isArrayCell: (address) => {
        calls.isArrayCell += 1;
        return engine.isArrayCell(address);
      },
    }));
    const loaded = loadWorkbook(m, build);
    try {
      const result = analyze(loaded, m);
      const total = 2 * 1048576;
      expect(result.findings).toHaveLength(total);
      expect(brief([result.findings[0] as Finding, result.findings[1] as Finding])).toEqual([
        'cannotTest S!A1 arrayFormula',
        'cannotTest S!B1 arrayFormula',
      ]);
      expect(brief([result.findings[total - 1] as Finding])).toEqual([
        'cannotTest S!B1048576 arrayFormula',
      ]);
      expect(result.marks.get('S!B524288')).toEqual([{ type: 'arrayFormula' }]);
      expect(result.marks.has('S!C1')).toBe(false);
      expect(calls.dependents).toBeLessThanOrEqual(10);
      expect(calls.isArrayCell).toBeLessThanOrEqual(50);
    } finally {
      loaded.engine.destroy();
    }
  }, 300000);
});

// PR #31 review round 2, blocking 1: an allocation failure in an analysis is not an ordinary throw.
// It reaches the host as the same object, which answers out_of_memory, so a load never reports
// success after one.
describe('an allocation failure during analysis', () => {
  const unsorted = [...column('A', [3, 1, 2]), f('B1', 'MATCH(2,A1:A3,1)')];
  const matrixThrows = (error: unknown): EngineBuilder =>
    patching((engine) => ({
      calculateFormula: (text, sheetId) => {
        if (text.includes('A1:A3')) throw error;
        return engine.calculateFormula(text, sheetId);
      },
    }));

  it('control: the lookup warns when nothing throws', () => {
    expect(brief(run(model([sheet('S', unsorted)])).findings)).toEqual(['lookupWarning S!B1']);
  });

  it('an ordinary throw while reading the lookup range gives no warning and the load goes on', () => {
    expect(brief(run(model([sheet('S', unsorted)]), matrixThrows(new Error('boom'))).findings)).toEqual([]);
  });

  it('an allocation failure while reading the lookup range escapes as the same object', () => {
    const failure = new RangeError('Invalid array length');
    expect(thrownBy(() => run(model([sheet('S', unsorted)]), matrixThrows(failure)))).toBe(failure);
  });

  it('an allocation failure while probing for spill cells escapes as the same object', () => {
    const spill = [...column('C', [1, 2, 3]), f('A1', 'FILTER(C1:C3,C1:C3>0)'), f('E1', '1/0')];
    const failure = new RangeError('Invalid typed array length: 99');
    const probeThrows = patching((engine) => ({
      arrayExtent: (address) => {
        if (address.row === 0 && address.col === 4) throw failure;
        return engine.arrayExtent(address);
      },
    }));
    expect(thrownBy(() => run(model([sheet('S', spill)]), probeThrows))).toBe(failure);
  });
});

// PR #32 review round 1, blocking 1: a table written with a padded row is still one cell (9.12).
describe('a one-cell lookup table with a padded row', () => {
  it('VLOOKUP(1,H01,1,0) is cannotTest with oneCellLookup', () => {
    const cells = [num('H1', 1), f('A1', 'VLOOKUP(1,H01,1,0)')];
    expect(brief(run(model([sheet('S', cells)])).findings)).toEqual(['cannotTest S!A1 oneCellLookup']);
  });
});

