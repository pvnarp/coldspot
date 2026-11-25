import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import { isPlainData } from '../../model/isPlainData';
import type {
  CellModel,
  ErrorLiteral,
  SheetModel,
  WorkbookModel,
} from '../../model/workbook';
import { NetworkDisabledError } from '../../worker/lockdown';
import { EngineFaultError } from '../cellResult';
import { buildEngine } from '../hyperformulaAdapter';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { analyzeLookups } from './lookups';
import { analyzeMarks } from './marks';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function err(address: string, code: ErrorLiteral): CellModel {
  return { address, kind: 'constant', value: { type: 'error', code } };
}
function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}
function column(letter: string, values: number[]): CellModel[] {
  return values.map((v, i) => num(`${letter}${i + 1}`, v));
}
function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
function model(sheets: SheetModel[]): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names: [], externalLinks: [] };
}
function lookupFindings(findings: Finding[]): Extract<Finding, { kind: 'lookupWarning' }>[] {
  return findings.filter(
    (x): x is Extract<Finding, { kind: 'lookupWarning' }> => x.kind === 'lookupWarning',
  );
}
function run(m: WorkbookModel, build?: EngineBuilder): Finding[] {
  const loaded = loadWorkbook(m, build);
  try {
    return analyzeLookups(loaded, m).findings;
  } finally {
    loaded.engine.destroy();
  }
}
function warned(m: WorkbookModel): string[] {
  return lookupFindings(run(m)).map((x) => `${x.cell.address}:${x.functions.join('+')}`);
}

const SORTED = [1, 2, 3];
const UNSORTED = [3, 1, 2];

describe('analyzeLookups: approximate lookups', () => {
  it('warns for an unsorted approximate VLOOKUP, with the exact Finding, and not for a sorted one', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        ...column('B', [10, 20, 30]),
        ...column('D', SORTED),
        ...column('E', [10, 20, 30]),
        f('G1', 'VLOOKUP(2,A1:B3,2)'),
        f('G2', 'VLOOKUP(2,D1:E3,2)'),
      ]),
    ]);
    const findings = run(m);
    expect(findings).toEqual([
      {
        kind: 'lookupWarning',
        cell: { sheet: 'S', address: 'G1' },
        formula: 'VLOOKUP(2,A1:B3,2)',
        functions: ['VLOOKUP'],
        message:
          'The result of this VLOOKUP lookup depends on the order of the data, so a person should check it.',
      },
    ]);
    expect(isPlainData(findings)).toBe(true);
  });

  it('never warns for an exact lookup, however the exact mode is written', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        ...column('B', [10, 20, 30]),
        f('D1', 'VLOOKUP(2,A1:B3,2,FALSE)'),
        f('D2', 'VLOOKUP(2,A1:B3,2,0)'),
        f('D3', 'VLOOKUP(2,A1:B3,2,)'),
        f('D4', 'MATCH(2,A1:A3,0)'),
        f('D5', 'MATCH(2,A1:A3,Z9)'),
        f('D6', 'XLOOKUP(2,A1:A3,B1:B3)'),
        f('D7', 'XLOOKUP(2,A1:A3,B1:B3,"nf",0,1)'),
      ]),
    ]);
    expect(warned(m)).toEqual([]);
  });

  it('warns for an HLOOKUP over an unsorted first row and not over a sorted one', () => {
    const m = model([
      sheet('S', [
        num('A1', 3),
        num('B1', 1),
        num('C1', 2),
        num('A2', 7),
        num('B2', 8),
        num('C2', 9),
        num('A5', 1),
        num('B5', 2),
        num('C5', 3),
        num('A6', 7),
        num('B6', 8),
        num('C6', 9),
        f('E1', 'HLOOKUP(2,A1:C2,2)'),
        f('E2', 'HLOOKUP(2,A5:C6,2)'),
      ]),
    ]);
    expect(warned(m)).toEqual(['E1:HLOOKUP']);
  });

  it('MATCH with a negative type needs descending order, and a positive type needs ascending', () => {
    const m = model([
      sheet('S', [
        ...column('A', SORTED),
        ...column('B', [3, 2, 1]),
        f('D1', 'MATCH(2,A1:A3,-1)'),
        f('D2', 'MATCH(2,B1:B3,-1)'),
        f('D3', 'MATCH(2,B1:B3,1)'),
        f('D4', 'MATCH(2,A1:A3,1)'),
        f('D5', 'MATCH(2,A1:A3)'),
      ]),
    ]);
    expect(warned(m)).toEqual(['D1:MATCH', 'D3:MATCH']);
  });

  it('XLOOKUP warns for search_mode 2 over unsorted data and -2 over ascending data', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        ...column('B', SORTED),
        ...column('C', [5, 6, 7]),
        f('E1', 'XLOOKUP(2,A1:A3,C1:C3,"nf",0,2)'),
        f('E2', 'XLOOKUP(2,B1:B3,C1:C3,"nf",0,2)'),
        f('E3', 'XLOOKUP(2,B1:B3,C1:C3,"nf",0,-2)'),
        ...column('D', [3, 2, 1]),
        f('E4', 'XLOOKUP(2,D1:D3,C1:C3,"nf",0,-2)'),
      ]),
    ]);
    expect(warned(m)).toEqual(['E1:XLOOKUP', 'E3:XLOOKUP']);
  });

  it('XLOOKUP with match_mode -1 or 1 and a default search_mode gives no warning (11.13)', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        ...column('C', [5, 6, 7]),
        f('E1', 'XLOOKUP(2,A1:A3,C1:C3,"nf",-1)'),
        f('E2', 'XLOOKUP(2,A1:A3,C1:C3,"nf",1,1)'),
        f('E3', 'XLOOKUP(2,A1:A3,C1:C3,"nf",-1,-1)'),
        f('E4', 'XLOOKUP(2,A1:A3,C1:C3,"nf",1,)'),
      ]),
    ]);
    expect(warned(m)).toEqual([]);
  });

  it('a LOOKUP is always approximate and ascending, and carries both the mark and the warning', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        ...column('B', [10, 20, 30]),
        ...column('D', SORTED),
        f('F1', 'LOOKUP(2,A1:A3,B1:B3)'),
        f('F2', 'IFERROR(LOOKUP(2,A1:A3),0)'),
        f('F3', 'LOOKUP(2,D1:D3)'),
      ]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      const marks = analyzeMarks(loaded, m);
      expect(marks.marks.get('S!F1')).toEqual([{ type: 'unsupportedFunction', functions: ['LOOKUP'] }]);
      expect(marks.marks.get('S!F2')).toEqual([{ type: 'unsupportedFunction', functions: ['LOOKUP'] }]);
      expect(lookupFindings(analyzeLookups(loaded, m).findings).map((x) => x.cell.address)).toEqual([
        'F1',
        'F2',
      ]);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('a MATCH with an empty-text third argument carries the 11.18 mark and the warning over an unsorted range', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        ...column('D', SORTED),
        f('F1', 'MATCH(2,A1:A3,"")'),
        f('F2', 'MATCH(2,D1:D3,"")'),
      ]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      const marks = analyzeMarks(loaded, m);
      expect(marks.marks.get('S!F1')).toEqual([{ type: 'matchEmptyText' }]);
      expect(marks.marks.get('S!F2')).toEqual([{ type: 'matchEmptyText' }]);
      expect(lookupFindings(analyzeLookups(loaded, m).findings).map((x) => x.cell.address)).toEqual([
        'F1',
      ]);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('a range that holds an error is not sorted, so the lookup warns', () => {
    const m = model([
      sheet('S', [
        num('A1', 1),
        err('A2', '#N/A'),
        num('A3', 3),
        f('C1', 'MATCH(2,A1:A3,1)'),
        num('E1', 1),
        num('E2', 2),
        num('E3', 3),
        f('C2', 'MATCH(2,E1:E3,1)'),
      ]),
    ]);
    expect(warned(m)).toEqual(['C1:MATCH']);
  });

  it('names every warned function once, A to Z, in one Finding per cell', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        ...column('B', [10, 20, 30]),
        f('D1', 'VLOOKUP(2,A1:B3,2)+MATCH(2,A1:A3,1)+MATCH(1,A1:A3,1)'),
      ]),
    ]);
    const [finding] = lookupFindings(run(m));
    expect(finding?.functions).toEqual(['MATCH', 'VLOOKUP']);
    expect(finding?.message).toBe(
      'The results of these MATCH and VLOOKUP lookups depend on the order of the data, so a person should check them.',
    );
    expect(lookupFindings(run(m))).toHaveLength(1);
  });

  it('lists findings by sheet order and then row-major order', () => {
    const body = [...column('A', UNSORTED)];
    const m = model([
      sheet('Zed', [...body, f('C1', 'MATCH(2,A1:A3,1)'), f('B2', 'MATCH(2,A1:A3,1)')]),
      sheet('Alpha', [...body, f('B1', 'MATCH(2,A1:A3,1)')]),
    ]);
    expect(
      lookupFindings(run(m)).map((x) => `${x.cell.sheet}!${x.cell.address}`),
    ).toEqual(['Zed!C1', 'Zed!B2', 'Alpha!B1']);
  });
});

describe('analyzeLookups: copied formulas and verdict keys', () => {
  it('11.9: two copied MATCH over FILTER formulas in rows 2 and 3 warn for the unsorted vector only', () => {
    const m = model([
      sheet('S', [
        ...column('A', [1, 2, 9, 3]),
        ...column('B', [2, 2, 3, 3]),
        f('D2', 'MATCH(5,FILTER($A$1:$A$4,$B$1:$B$4=ROW()),1)'),
        f('D3', 'MATCH(5,FILTER($A$1:$A$4,$B$1:$B$4=ROW()),1)'),
      ]),
    ]);
    expect(warned(m)).toEqual(['D3:MATCH']);
  });

  it('two MATCH calls over the same ascending range with modes 1 and -1 get opposite verdicts', () => {
    const m = model([
      sheet('S', [
        ...column('A', SORTED),
        f('C1', 'MATCH(2,A1:A3,1)'),
        f('C2', 'MATCH(2,A1:A3,-1)'),
        f('C3', 'MATCH(2,A1:A3,1)+MATCH(2,A1:A3,-1)'),
      ]),
    ]);
    expect(warned(m)).toEqual(['C2:MATCH', 'C3:MATCH']);
  });

  it('VLOOKUP and HLOOKUP over one matrix judge their own vector', () => {
    const m = model([
      sheet('S', [
        num('A1', 1),
        num('B1', 5),
        num('C1', 2),
        num('A2', 2),
        num('B2', 6),
        num('C2', 3),
        num('A3', 3),
        num('B3', 7),
        num('C3', 4),
        f('E1', 'VLOOKUP(2,A1:C3,2)'),
        f('E2', 'HLOOKUP(2,A1:C3,2)'),
      ]),
    ]);
    // The first column 1, 2, 3 is sorted. The first row 1, 5, 2 is not.
    expect(warned(m)).toEqual(['E2:HLOOKUP']);
  });

  it('a mode argument with ROW() in a cell copied down reads its own row', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        num('H1', 0),
        num('H5', 1),
        f('C1', 'MATCH(2,A1:A3,INDEX($H$1:$H$20,ROW(),1))'),
        f('C5', 'MATCH(2,A1:A3,INDEX($H$1:$H$20,ROW(),1))'),
      ]),
    ]);
    // C1 reads H1 = 0 (exact, no warning). C5 reads H5 = 1 (approximate, unsorted).
    expect(warned(m)).toEqual(['C5:MATCH']);
  });

  it('ROW(A5) with an argument is unchanged', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        num('H1', 0),
        num('H5', 1),
        f('C1', 'MATCH(2,A1:A3,INDEX($H$1:$H$20,ROW(A5),1))'),
      ]),
    ]);
    // Read at row 5 it is H5 = 1 and warns. A substituted ROW(A5) would read H1 = 0 and not warn.
    expect(warned(m)).toEqual(['C1:MATCH']);
  });

  it('argument-less COLUMN() is replaced by the column of the formula cell', () => {
    const m = model([
      sheet('S', [
        ...column('A', UNSORTED),
        num('H1', 0),
        num('I1', 0),
        num('J1', 1),
        num('K1', 0),
        f('C1', 'MATCH(2,A1:A3,INDEX($H$1:$K$1,1,COLUMN()))'),
      ]),
    ]);
    // Column 3 reads J1 = 1 and warns. An evaluation at column 1 would read H1 = 0 and not warn.
    expect(warned(m)).toEqual(['C1:MATCH']);
  });
});

describe('analyzeLookups: faults and throws', () => {
  function wrapped(onCalculate: (formula: string) => void): EngineBuilder {
    return (sheets, config, builtIn) => {
      const engine = buildEngine(sheets, config, builtIn);
      return {
        ...engine,
        calculateFormula: (formula, sheetId) => {
          onCalculate(formula);
          return engine.calculateFormula(formula, sheetId);
        },
      };
    };
  }
  const cells = [
    ...column('A', UNSORTED),
    ...column('B', [10, 20, 30]),
    ...column('D', UNSORTED),
    ...column('E', [10, 20, 30]),
    f('G1', 'VLOOKUP(2,A1:B3,2)'),
    f('G2', 'VLOOKUP(2,D1:E3,2)'),
  ];

  it('a throw while reading one range gives no warning for that call and the load goes on', () => {
    let hits = 0;
    const build = wrapped((formula) => {
      if (formula.includes('A1:B3')) {
        hits += 1;
        throw new Error('boom');
      }
    });
    const found = lookupFindings(run(model([sheet('S', cells)]), build));
    expect(hits).toBe(1);
    expect(found.map((x) => x.cell.address)).toEqual(['G2']);
  });

  it('an EngineFaultError from the engine read is not swallowed', () => {
    const build = wrapped(() => {
      throw new EngineFaultError('license');
    });
    expect(() => run(model([sheet('S', cells)]), build)).toThrow(EngineFaultError);
  });

  it('a NetworkDisabledError thrown during one call is not swallowed either', () => {
    const build = wrapped((formula) => {
      if (formula.includes('A1:B3')) throw new NetworkDisabledError('fetch');
    });
    expect(() => run(model([sheet('S', cells)]), build)).toThrow(NetworkDisabledError);
  });

  it('an EngineFaultError or NetworkDisabledError from the argument evaluator is not swallowed', () => {
    const m = model([sheet('S', [...column('A', UNSORTED), f('C1', 'MATCH(2,A1:A3,Z1)')])]);
    const loaded = loadWorkbook(m);
    try {
      expect(() =>
        analyzeLookups(loaded, m, () => {
          throw new EngineFaultError('license');
        }),
      ).toThrow(EngineFaultError);
      expect(() =>
        analyzeLookups(loaded, m, () => {
          throw new NetworkDisabledError('fetch');
        }),
      ).toThrow(NetworkDisabledError);
    } finally {
      loaded.engine.destroy();
    }
  });
});
