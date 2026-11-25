import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { DefinedNameModel, WorkbookModel } from '../../model/workbook';
import { NetworkDisabledError } from '../../worker/lockdown';
import { column, f, model, num, patching, sheet, thrownBy } from '../../testing/analysisFixtures';
import { EngineFaultError } from '../cellResult';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeLookups } from './lookups';
import type { LookupStats } from './lookups';
import { analyzeMarks, markKey } from './marks';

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

describe('PR #29 review round 2, blocking 4', () => {
  const keys = (name: string): WorkbookModel['sheets'][number] => sheet(name, column('A', [3, 1, 2]));

  it('arithmetic before a sheet qualifier is a computed range, so the evaluator reads the array', () => {
    const m = model([keys('Data'), sheet('S', [f('A1', 'MATCH(2,1*Data!A1:A3,1)')])]);
    expect(warned(m)).toEqual(['S!A1:MATCH']);
  });

  it('arithmetic after the qualified reference is still a computed range', () => {
    const m = model([keys('Data'), sheet('S', [f('A1', 'MATCH(2,Data!A1:A3*1,1)')])]);
    expect(warned(m)).toEqual(['S!A1:MATCH']);
  });

  it('a quoted sheet name behaves the same in both operand orders', () => {
    const m = model([
      keys('My Data'),
      sheet('S', [f('A1', "MATCH(2,1*'My Data'!A1:A3,1)"), f('A2', "MATCH(2,'My Data'!A1:A3*1,1)")]),
    ]);
    expect(warned(m)).toEqual(['S!A1:MATCH', 'S!A2:MATCH']);
  });

  it('a plain qualified reference is still read as written, with no warning for sorted keys', () => {
    const m = model([
      sheet('Data', column('A', [1, 2, 3])),
      sheet('S', [f('A1', 'MATCH(2,Data!A1:A3,1)'), f('A2', "MATCH(2,1*Data!A1:A3,1)")]),
    ]);
    expect(warned(m)).toEqual([]);
  });
});

describe('PR #29 review round 2, blocking 5', () => {
  const data = sheet('Data', [num('A1', 2), num('B1', 3), num('C1', 4), num('A2', 1)]);
  const bands = (scope: string | null, reference: string, name = 'Bands'): DefinedNameModel => ({
    name,
    scope,
    reference,
  });

  it('a named whole-column range takes its declared shape from the name definition', () => {
    const m = model(
      [data, sheet('Summary', [f('A1', 'LOOKUP(2,Bands)')])],
      [bands(null, 'Data!$A:$C')],
    );
    expect(warned(m)).toEqual(['Summary!A1:LOOKUP']);
  });

  it('control: the same name over one row reads the first row, which is sorted', () => {
    const m = model(
      [data, sheet('Summary', [f('A1', 'LOOKUP(2,Bands)')])],
      [bands(null, 'Data!$A$1:$C$1')],
    );
    expect(warned(m)).toEqual([]);
  });

  it('a direct use resolves local first: the sheet-scope name wins on its own sheet only', () => {
    const m = model(
      [data, sheet('Summary', [f('A1', 'LOOKUP(2,Bands)')]), sheet('Other', [f('A1', 'LOOKUP(2,Bands)')])],
      [bands(null, 'Data!$A:$C'), bands('Summary', 'Data!$A$1:$C$1')],
    );
    expect(warned(m)).toEqual(['Other!A1:LOOKUP']);
  });

  it('a name inside a name body resolves at workbook scope, even from a sheet-scope definition', () => {
    const m = model(
      [data, sheet('Summary', [f('A1', 'LOOKUP(2,Outer)')])],
      [
        bands(null, 'Data!$A:$C'),
        bands('Summary', 'Data!$A$1:$C$1'),
        bands('Summary', 'Bands', 'Outer'),
      ],
    );
    expect(warned(m)).toEqual(['Summary!A1:LOOKUP']);
  });

  it('a name that refers to itself ends and falls back to the matrix', () => {
    const m = model(
      [data, sheet('Summary', [f('A1', 'LOOKUP(2,Loop)')])],
      [bands(null, 'Loop', 'Loop')],
    );
    expect(() => warned(m)).not.toThrow();
  });
});

describe('PR #29 review round 2, should fix: stacked blocks over the same growing prefixes', () => {
  it('holds no matrix once the verdict of each range is known, whatever the later blocks look up', () => {
    const rows = 60;
    // Two vertically stacked blocks: the second block repeats every prefix of the first.
    const block = (offset: number, key: number): ReturnType<typeof f>[] =>
      Array.from({ length: rows }, (_, i) => f(`C${offset + i + 1}`, `MATCH(${key},$A$1:A${i + 1},1)`));
    const cells = [
      ...column('A', Array.from({ length: rows }, (_, i) => i + 1)),
      ...block(0, 2),
      ...block(rows, 5),
    ];
    const m = model([sheet('S', cells)]);
    const loaded = loadWorkbook(m);
    const stats: LookupStats = { retainedMatrices: Number.NaN, peakRetainedMatrices: Number.NaN };
    try {
      expect(analyzeLookups(loaded, m, undefined, stats).findings).toEqual([]);
      expect(stats.peakRetainedMatrices).toBeLessThanOrEqual(1);
      expect(stats.retainedMatrices).toBe(0);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 2, should fix: fault identity at the matrix read', () => {
  const m = model([sheet('S', [...column('A', [3, 1, 2]), f('C1', 'MATCH(2,A1:A3,1)')])]);
  // Only the evaluation of the range expression throws; the literal mode `1` evaluates normally.
  const throwing = (thrown: unknown): EngineBuilder =>
    patching((engine) => ({
      calculateFormula: (formula, sheetId) => {
        if (formula === '=A1:A3') throw thrown;
        return engine.calculateFormula(formula, sheetId);
      },
    }));

  it('an EngineFaultError from the range read escapes as the same object', () => {
    const fault = new EngineFaultError('license');
    expect(thrownBy(() => warned(m, throwing(fault)))).toBe(fault);
  });

  it('a NetworkDisabledError from the range read escapes as the same object', () => {
    const disabled = new NetworkDisabledError('fetch');
    expect(thrownBy(() => warned(m, throwing(disabled)))).toBe(disabled);
  });

  it('an ordinary throw from the range read gives no warning and no throw', () => {
    expect(warned(m, throwing(new Error('boom')))).toEqual([]);
  });
});

describe('PR #29 review round 2, should fix: rectangular lookup modes with an empty top-left text', () => {
  const rectangle = (h2: 'text' | 'number'): WorkbookModel =>
    model([
      sheet('S', [
        ...column('A', [1, 3, 2]),
        h2 === 'text'
          ? { address: 'H2', kind: 'constant', value: { type: 'text', value: '' } }
          : num('H2', 1),
        num('I2', 1),
        num('H3', 1),
        num('I3', 1),
        f('C1', 'MATCH(2,A1:A3,$H$2:$I$3)'),
      ]),
    ]);

  it('the mode of a rectangle is an error value, so no matchEmptyText mark appears for an empty-text corner', () => {
    const m = rectangle('text');
    const loaded = loadWorkbook(m);
    try {
      const reasons = (analyzeMarks(loaded, m).marks.get(markKey('S', 'C1')) ?? []).map((r) => r.type);
      expect(reasons).not.toContain('matchEmptyText');
    } finally {
      loaded.engine.destroy();
    }
  });

  it('the warning still follows the error-valued mode, whatever the top-left cell holds', () => {
    expect(warned(rectangle('text'))).toEqual(['S!C1:MATCH']);
    expect(warned(rectangle('number'))).toEqual(['S!C1:MATCH']);
  });
});

describe('PR #29 review round 2, nit: the wide-array LOOKUP reads its first row', () => {
  it('a wide array with a sorted first row and an unsorted first column gives no warning', () => {
    const m = model([
      sheet('Data', [num('A1', 1), num('B1', 2), num('C1', 3), num('A2', 0)]),
      sheet('Sum', [f('A1', 'LOOKUP(2,Data!A1:C2)')]),
    ]);
    expect(warned(m)).toEqual([]);
  });

  it('a wide array with an unsorted first row and a sorted first column warns', () => {
    const m = model([
      sheet('Data', [num('A1', 1), num('B1', 3), num('C1', 2), num('A2', 2)]),
      sheet('Sum', [f('A1', 'LOOKUP(2,Data!A1:C2)')]),
    ]);
    expect(warned(m)).toEqual(['Sum!A1:LOOKUP']);
  });
});
