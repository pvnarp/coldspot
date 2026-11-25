import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { Finding } from '../../model/findings';
import type {
  CellModel,
  DefinedNameModel,
  SheetModel,
  WorkbookModel,
} from '../../model/workbook';
import { NetworkDisabledError } from '../../worker/lockdown';
import { EngineFaultError } from '../cellResult';
import { loadWorkbook } from '../loadWorkbook';
import { createArgEvaluator, substituteOrigin } from './evaluateArg';
import { analyzeMarks, markKey } from './marks';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}
function fa(address: string, formula: string, arrayRange: string): CellModel {
  return { address, kind: 'formula', formula, arrayRange };
}
function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
function model(sheets: SheetModel[], names: DefinedNameModel[] = []): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names, externalLinks: [] };
}
function analyze(m: WorkbookModel): ReturnType<typeof analyzeMarks> {
  const loaded = loadWorkbook(m);
  try {
    return analyzeMarks(loaded, m);
  } finally {
    loaded.engine.destroy();
  }
}
function reasonTypes(result: ReturnType<typeof analyzeMarks>, address: string): string[] {
  return (result.marks.get(markKey('S', address)) ?? []).map((r) => r.type);
}
function cannotTest(findings: Finding[]): Extract<Finding, { kind: 'cannotTest' }>[] {
  return findings.filter((x): x is Extract<Finding, { kind: 'cannotTest' }> => x.kind === 'cannotTest');
}

describe('analyzeMarks: own reasons', () => {
  it('marks an unsupported function wrapped in IFERROR although the engine returns a number', () => {
    const m = model([sheet('S', [f('A1', 'IFERROR(FOOBAR(1),7)')])]);
    const loaded = loadWorkbook(m);
    const id = loaded.engine.sheetId('S') ?? 0;
    expect(loaded.engine.cellValue({ sheet: id, row: 0, col: 0 })).toBe(7);
    loaded.engine.destroy();
    expect(analyze(m).findings).toEqual([
      {
        kind: 'cannotTest',
        cell: { sheet: 'S', address: 'A1' },
        formula: 'IFERROR(FOOBAR(1),7)',
        reason: { type: 'unsupportedFunction', functions: ['FOOBAR'] },
        message: 'This cell uses FOOBAR, which Coldspot cannot calculate, so it cannot be tested.',
      },
    ]);
  });

  it('marks a formula that the engine cannot read as unparsable, and leaves a readable one alone', () => {
    const result = analyze(
      model([sheet('S', [num('A1', 1), f('B1', '1+'), f('B2', 'Table1[Col]'), f('B3', 'A1+1')])]),
    );
    expect(reasonTypes(result, 'B1')).toEqual(['unparsable']);
    expect(reasonTypes(result, 'B2')).toEqual(['unparsable']);
    expect(result.marks.has(markKey('S', 'B3'))).toBe(false);
  });

  it('lists several reasons of one cell in the order of 9.2, upstream last', () => {
    const result = analyze(
      model([sheet('S', [f('A1', 'NOW()'), f('B1', 'A1+FOOBAR(1)+RAND()')])]),
    );
    expect(reasonTypes(result, 'B1')).toEqual(['unsupportedFunction', 'volatile', 'upstream']);
    expect(cannotTest(result.findings).map((x) => x.cell.address + ':' + x.reason.type)).toEqual([
      'A1:volatile',
      'B1:unsupportedFunction',
      'B1:volatile',
      'B1:upstream',
    ]);
  });

  it('reads the argument of MATCH at the formula cell: row 2 reads H2 (empty text), row 1 reads H1 (0)', () => {
    const match = 'MATCH(1,$A$1:$A$3,INDEX($H$1:$H$20,ROW(),1))';
    const result = analyze(
      model([
        sheet('S', [
          num('A1', 1),
          num('A2', 2),
          num('A3', 3),
          f('D1', match),
          f('D2', match),
          num('H1', 0),
          f('H2', '""'),
        ]),
      ]),
    );
    expect(reasonTypes(result, 'D2')).toEqual(['matchEmptyText']);
    expect(result.marks.has(markKey('S', 'D1'))).toBe(false);
  });

  it('marks a cell that uses a name whose sheet-local body reads the workbook RAND() name', () => {
    const result = analyze(
      model(
        [sheet('S', [f('A1', 'PayRate')])],
        [
          { name: 'BaseRate', scope: null, reference: 'RAND()' },
          { name: 'BaseRate', scope: 'S', reference: '1' },
          { name: 'PayRate', scope: 'S', reference: 'BaseRate*2' },
        ],
      ),
    );
    expect(cannotTest(result.findings).map((x) => x.reason)).toEqual([
      { type: 'volatileViaName', name: 'PayRate', functions: ['RAND'] },
    ]);
    expect(cannotTest(result.findings)[0]?.message).toBe(
      'This cell uses the name PayRate, whose definition uses RAND, which gives a different result each time, so it cannot be tested.',
    );
  });
});

describe('analyzeMarks: propagation', () => {
  it('attributes dependents to the nearest marked cell, also those with their own reasons', () => {
    const result = analyze(
      model([
        sheet('S', [
          f('A1', 'NOW()'),
          f('B1', 'A1+1'),
          f('C1', 'B1+1'),
          f('D1', 'FOOBAR(C1)'),
          f('E1', 'D1+1'),
        ]),
      ]),
    );
    const upstream = (address: string): unknown =>
      (result.marks.get(markKey('S', address)) ?? []).find((r) => r.type === 'upstream');
    expect(upstream('B1')).toEqual({ type: 'upstream', upstream: { sheet: 'S', address: 'A1' } });
    expect(upstream('C1')).toEqual({ type: 'upstream', upstream: { sheet: 'S', address: 'A1' } });
    expect(upstream('D1')).toEqual({ type: 'upstream', upstream: { sheet: 'S', address: 'A1' } });
    expect(reasonTypes(result, 'D1')).toEqual(['unsupportedFunction', 'upstream']);
    expect(upstream('E1')).toEqual({ type: 'upstream', upstream: { sheet: 'S', address: 'D1' } });
    expect(result.marks.has(markKey('S', 'A1'))).toBe(true);
    expect(reasonTypes(result, 'A1')).toEqual(['volatile']);
  });

  it('reaches a dependent through a range', () => {
    const result = analyze(
      model([sheet('S', [f('A1', 'NOW()'), num('A2', 2), f('B1', 'SUM(A1:A2)')])]),
    );
    expect(result.marks.get(markKey('S', 'B1'))).toEqual([
      { type: 'upstream', upstream: { sheet: 'S', address: 'A1' } },
    ]);
    expect(cannotTest(result.findings)[1]?.message).toBe(
      'This cell depends on S!A1, which cannot be tested, so it cannot be tested either.',
    );
  });

  it('reaches a dependent through a defined name, and survives a name that uses itself', () => {
    const result = analyze(
      model(
        [sheet('S', [f('A1', 'NOW()'), f('B1', 'Rate*2'), f('C1', 'Loop')])],
        [
          { name: 'Rate', scope: null, reference: 'S!$A$1' },
          { name: 'Loop', scope: null, reference: 'Loop+1' },
        ],
      ),
    );
    expect(result.marks.get(markKey('S', 'B1'))).toEqual([
      { type: 'upstream', upstream: { sheet: 'S', address: 'A1' } },
    ]);
  });
});

describe('analyzeMarks: array formulas', () => {
  it('marks every cell of an annotated array range, and its dependents get upstream marks', () => {
    const result = analyze(
      model([
        sheet('S', [
          num('A1', 1),
          num('A2', 2),
          num('A3', 3),
          fa('B1', 'FILTER(A1:A3,A1:A3>0)', 'B1:B3'),
          f('C2', 'B2+1'),
        ]),
      ]),
    );
    for (const address of ['B1', 'B2', 'B3']) {
      expect(reasonTypes(result, address)).toEqual(['arrayFormula']);
    }
    // The engine tracks the whole array as one vertex at the anchor, so the dependency on B2 is
    // reported on B1, which is a marked cell of the same array (observed, HyperFormula 3.5.0).
    expect(result.marks.get(markKey('S', 'C2'))).toEqual([
      { type: 'upstream', upstream: { sheet: 'S', address: 'B1' } },
    ]);
    const b2 = cannotTest(result.findings).find((x) => x.cell.address === 'B2');
    expect(b2?.formula).toBe('');
    expect(b2?.message).toBe(
      'This cell is part of an array formula, which Coldspot does not test, so it cannot be tested.',
    );
  });

  it('PR #28 review round 5, blocking 2 (spill discovery): finds D3, D4 and D5 of a ROW()-dependent spill with no address supplied', () => {
    const m = model([
      sheet('S', [
        num('A1', 1),
        num('A2', 2),
        num('A3', 3),
        f('D3', 'FILTER($A$1:$A$3,$A$1:$A$3<=ROW())'),
      ]),
    ]);
    const result = analyze(m);
    const array = cannotTest(result.findings).filter((x) => x.reason.type === 'arrayFormula');
    expect(array.map((x) => x.cell.address)).toEqual(['D3', 'D4', 'D5']);
    expect(result.marks.has(markKey('S', 'D2'))).toBe(false);
    expect(result.marks.has(markKey('S', 'D6'))).toBe(false);
    expect(array.every((x) => x.message === 'This cell is part of an array formula, which Coldspot does not test, so it cannot be tested.')).toBe(true);
  });

  it('does not mark a scalar SUM(FILTER(...)) as an array formula', () => {
    const result = analyze(
      model([
        sheet('S', [num('A1', 1), num('A2', 2), f('B1', 'SUM(FILTER(A1:A2,A1:A2>0))')]),
      ]),
    );
    expect(result.marks.size).toBe(0);
  });
});

describe('analyzeMarks: results and errors', () => {
  it('produces plain data and no Finding for a workbook without marks', () => {
    const result = analyze(model([sheet('S', [num('A1', 1), f('B1', 'A1+1')])]));
    expect(result.findings).toEqual([]);
    expect(isPlainData(result.findings)).toBe(true);
    const marked = analyze(model([sheet('S', [f('A1', 'NOW()')])]));
    expect(isPlainData(marked.findings)).toBe(true);
  });

  it('does not swallow an EngineFaultError or a NetworkDisabledError from the argument evaluation', () => {
    const m = model([sheet('S', [num('A1', 1), f('B1', 'MATCH(1,A1:A1,Z1)')])]);
    const loaded = loadWorkbook(m);
    try {
      expect(() =>
        analyzeMarks(loaded, m, () => {
          throw new EngineFaultError('license');
        }),
      ).toThrow(EngineFaultError);
      expect(() =>
        analyzeMarks(loaded, m, () => {
          throw new NetworkDisabledError('fetch');
        }),
      ).toThrow(NetworkDisabledError);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('substituteOrigin and the argument evaluator', () => {
  it('replaces argument-less ROW() and COLUMN() and leaves everything else', () => {
    expect(substituteOrigin('INDEX($H$1:$H$20,ROW(),1)', 5, 4)).toBe('INDEX($H$1:$H$20,5,1)');
    expect(substituteOrigin('COLUMN()+row( )', 5, 4)).toBe('4+5');
    expect(substituteOrigin('ROW(A5)', 9, 9)).toBe('ROW(A5)');
    expect(substituteOrigin('"ROW()"&ROW()', 3, 1)).toBe('"ROW()"&3');
    expect(substituteOrigin("'ROW()'!A1", 3, 1)).toBe("'ROW()'!A1");
  });

  it('reads a reference to an empty cell as empty, and a cell in row 5 reads H5', () => {
    const m = model([
      sheet('S', [num('H1', 0), num('H5', 7), f('H2', '""')]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      const evaluate = createArgEvaluator(loaded);
      const at = (row: number): unknown =>
        evaluate('INDEX($H$1:$H$20,ROW(),1)', { sheet: 'S', row, column: 1 });
      expect(at(5)).toEqual({ type: 'number', value: 7 });
      expect(at(2)).toEqual({ type: 'text', value: '' });
      expect(at(3)).toEqual({ type: 'empty' });
      expect(evaluate('Z9', { sheet: 'S', row: 1, column: 1 })).toEqual({ type: 'empty' });
      expect(evaluate('1/0', { sheet: 'S', row: 1, column: 1 })).toEqual({ type: 'error' });
    } finally {
      loaded.engine.destroy();
    }
  });
});
