import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { NetworkDisabledError } from '../../worker/lockdown';
import { column, f, model, num, patching, sheet, thrownBy } from '../../testing/analysisFixtures';
import { EngineFaultError } from '../cellResult';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeLookups } from './lookups';
import type { LookupStats } from './lookups';

function warned(m: WorkbookModel, build?: EngineBuilder): string[] {
  const loaded = loadWorkbook(m, build);
  try {
    return analyzeLookups(loaded, m).findings.flatMap((x: Finding) =>
      x.kind === 'lookupWarning' ? [`${x.cell.sheet}!${x.cell.address}:${x.functions.join('+')}`] : [],
    );
  } finally {
    loaded.engine.destroy();
  }
}

describe('PR #29 review round 1, blocking 3', () => {
  it('a whole-column LOOKUP over a declared array taller than wide reads its first column', () => {
    const m = model([
      sheet('Data', [num('A1', 2), num('B1', 3), num('C1', 4), num('A2', 1)]),
      sheet('Sum', [f('A1', 'LOOKUP(2,Data!A:C)')]),
    ]);
    // The first column is 2, 1 (not sorted), although the engine returns two rows by three columns.
    expect(warned(m)).toEqual(['Sum!A1:LOOKUP']);
  });

  it('control: the first column 1, 2 is sorted, so there is no warning although the first row is not', () => {
    const m = model([
      sheet('Data', [num('A1', 1), num('B1', 9), num('C1', 2), num('A2', 2)]),
      sheet('Sum', [f('A1', 'LOOKUP(2,Data!A:C)')]),
    ]);
    expect(warned(m)).toEqual([]);
  });

  it('a declared array wider than tall still reads its first row', () => {
    const m = model([
      sheet('Data', [num('A1', 3), num('B1', 1), num('C1', 2), num('A2', 1), num('A3', 2)]),
      sheet('Sum', [f('A1', 'LOOKUP(2,Data!A1:C3)'), f('A2', 'LOOKUP(2,Data!A1:C2)')]),
    ]);
    // A1:C3 is square, so 11.17 reads the first column (3, 1, 2): unsorted. A1:C2 is wider than
    // tall, so it reads the first row (3, 1, 2): unsorted.
    expect(warned(m)).toEqual(['Sum!A1:LOOKUP', 'Sum!A2:LOOKUP']);
  });
});

describe('PR #29 review round 1, blocking 4', () => {
  const keys = [...column('A', [3, 1, 2])];

  it('a thrown evaluation of the mode skips the call', () => {
    const m = model([sheet('S', [...keys, f('C1', 'MATCH(2,A1:A3,Settings[MatchMode])')])]);
    expect(warned(m)).toEqual([]);
  });

  it('control (11.12): an error value that the engine returns for the mode still warns', () => {
    const m = model([sheet('S', [...keys, f('C1', 'MATCH(2,A1:A3,1/0)')])]);
    expect(warned(m)).toEqual(['S!C1:MATCH']);
  });

  it('control: a throw in the mode of one call does not stop the next call of the cell', () => {
    const m = model([
      sheet('S', [...keys, f('C1', 'MATCH(2,A1:A3,Settings[MatchMode])+MATCH(2,A1:A3,1)')]),
    ]);
    expect(warned(m)).toEqual(['S!C1:MATCH']);
  });
});

describe('PR #29 review round 1, should fix: copied expanding lookups', () => {
  const rows = 120;
  const copies = Array.from({ length: rows }, (_, i) => f(`C${i + 1}`, `MATCH(2,$A$1:A${i + 1},1)`));

  it('holds no more than one matrix at a time when each prefix is used once', () => {
    const m = model([sheet('S', [...column('A', Array.from({ length: rows }, (_, i) => i + 1)), ...copies])]);
    const loaded = loadWorkbook(m);
    const stats: LookupStats = { retainedMatrices: Number.NaN, peakRetainedMatrices: Number.NaN };
    try {
      const found = analyzeLookups(loaded, m, undefined, stats).findings;
      expect(found).toEqual([]);
      expect(stats.peakRetainedMatrices).toBeLessThanOrEqual(1);
      expect(stats.retainedMatrices).toBe(0);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('keeps the cache identity: one evaluation for two calls with the same substituted range, released after the last', () => {
    const seen: string[] = [];
    const build = patching((engine) => ({
      calculateFormula: (formula, sheetId) => {
        seen.push(formula);
        return engine.calculateFormula(formula, sheetId);
      },
    }));
    const m = model([
      sheet('S', [
        ...column('A', [3, 2, 1]),
        f('C1', 'MATCH(2,$A$1:$A$3,1)'),
        f('C2', 'MATCH(2,$A$1:$A$3,1)'),
        f('C3', 'MATCH(2,$A$1:$A$3,-1)'),
      ]),
    ]);
    const loaded = loadWorkbook(m, build);
    const stats: LookupStats = { retainedMatrices: 0, peakRetainedMatrices: 0 };
    try {
      const found = analyzeLookups(loaded, m, undefined, stats).findings;
      expect(found.map((x) => (x.kind === 'lookupWarning' ? x.cell.address : ''))).toEqual(['C1', 'C2']);
      expect(seen.filter((x) => x === '=$A$1:$A$3')).toHaveLength(1);
      expect(stats.peakRetainedMatrices).toBe(1);
      expect(stats.retainedMatrices).toBe(0);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 1, nit: copied FILTER fixture of task 16.3 (row 8)', () => {
  it('two copied MATCH over FILTER formulas over A1:A8 and B1:B8 warn for the unsorted vector only', () => {
    const m = model([
      sheet('S', [
        ...column('A', [1, 2, 9, 3]),
        ...column('B', [2, 2, 3, 3]),
        f('D2', 'MATCH(5,FILTER($A$1:$A$8,$B$1:$B$8=ROW()),1)'),
        f('D3', 'MATCH(5,FILTER($A$1:$A$8,$B$1:$B$8=ROW()),1)'),
      ]),
    ]);
    expect(warned(m)).toEqual(['S!D3:MATCH']);
  });
});

describe('PR #29 review round 1, blocking 6 (identity of escaping errors)', () => {
  const m = model([sheet('S', [...column('A', [3, 1, 2]), f('C1', 'MATCH(2,A1:A3,1)')])]);

  it('an EngineFaultError from the matrix read escapes as the same object', () => {
    const fault = new EngineFaultError('license');
    const build = patching(() => ({
      calculateFormula: () => {
        throw fault;
      },
    }));
    expect(thrownBy(() => warned(m, build))).toBe(fault);
  });

  it('a NetworkDisabledError from the matrix read escapes as the same object', () => {
    const disabled = new NetworkDisabledError('fetch');
    const build = patching(() => ({
      calculateFormula: () => {
        throw disabled;
      },
    }));
    expect(thrownBy(() => warned(m, build))).toBe(disabled);
  });
});
