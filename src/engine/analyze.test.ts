import { describe, expect, it } from 'vitest';
import {
  cannotTestFinding,
  circularReferenceFinding,
  errorValueFinding,
  lookupWarningFinding,
  nameConflictFinding,
} from '../model/findings';
import type { Finding } from '../model/findings';
import type { CellModel, SheetModel, WorkbookModel } from '../model/workbook';
import { NetworkDisabledError } from '../worker/lockdown';
import { analyze } from './analyze';
import type { AnalysisResult } from './analyze';
import { EngineFaultError } from './cellResult';
import { buildEngine } from './hyperformulaAdapter';
import type { EngineAddress, EngineValue } from './hyperformulaAdapter';
import { loadWorkbook } from './loadWorkbook';
import type { EngineBuilder } from './loadWorkbook';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}
function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
function model(sheets: SheetModel[], names: WorkbookModel['names'] = []): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names, externalLinks: [] };
}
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
        return `nameConflict ${x.name}`;
      case 'outOfScope':
        return `outOfScope ${x.feature}`;
    }
  });
}

// Cell-by-cell fixture with one finding of every kind that `analyze` produces. The cells are listed
// out of order on purpose, and the second sheet comes first in the model.
const MIXED = model(
  [
    sheet('Second', [f('A1', '1/0'), f('C1', 'RANK(1,A1:A3)')]),
    sheet('First', [
      f('D2', 'B2+1'),
      f('B2', 'D2+1'),
      f('C3', 'NOW()'),
      num('A5', 3),
      num('A6', 1),
      num('A7', 2),
      f('E1', 'VLOOKUP(2,A5:A7,1)'),
      f('B1', '1/0'),
    ]),
  ],
  [{ name: 'true', scope: null, reference: '0' }],
);

describe('analyze: Finding order', () => {
  it('sorts by kind, then sheet order, then row-major order, and gives the exact Findings', () => {
    const result = run(MIXED);
    expect(result.findings).toEqual([
      cannotTestFinding({ sheet: 'Second', address: 'C1' }, 'RANK(1,A1:A3)', {
        type: 'unsupportedFunction',
        functions: ['RANK'],
      }),
      cannotTestFinding({ sheet: 'First', address: 'C3' }, 'NOW()', {
        type: 'volatile',
        functions: ['NOW'],
      }),
      lookupWarningFinding({ sheet: 'First', address: 'E1' }, 'VLOOKUP(2,A5:A7,1)', ['VLOOKUP']),
      errorValueFinding({ sheet: 'Second', address: 'A1' }, '1/0', '#DIV/0!'),
      errorValueFinding({ sheet: 'First', address: 'B1' }, '1/0', '#DIV/0!'),
      circularReferenceFinding([
        { cell: { sheet: 'First', address: 'B2' }, formula: 'D2+1' },
        { cell: { sheet: 'First', address: 'D2' }, formula: 'B2+1' },
      ]),
      nameConflictFinding('TRUE', null),
    ]);
  });

  it('puts the marks of the workbook in the marks map, keyed by sheet and address', () => {
    const result = run(MIXED);
    expect([...result.marks.keys()].sort()).toEqual(['First!C3', 'Second!C1']);
    expect(result.marks.get('Second!C1')).toEqual([
      { type: 'unsupportedFunction', functions: ['RANK'] },
    ]);
  });
});

describe('analyze: one cell, several Findings', () => {
  it('lists a LOOKUP cell once as marked and once as warned', () => {
    const m = model([
      sheet('S', [
        num('A1', 3),
        num('A2', 1),
        num('A3', 2),
        num('B1', 10),
        num('B2', 20),
        num('B3', 30),
        f('C1', 'LOOKUP(2,A1:A3,B1:B3)'),
      ]),
    ]);
    expect(brief(run(m).findings)).toEqual([
      'cannotTest S!C1 unsupportedFunction',
      'lookupWarning S!C1',
    ]);
  });

  it('lists the reasons of one cell in the order of 9.2', () => {
    // RANK is unsupported (rank 3) and NOW is volatile (rank 9). The cell is written so that the
    // volatile call comes first in the text.
    const m = model([sheet('S', [f('A1', 'NOW()+RANK(1,B1:B3)')])]);
    expect(brief(run(m).findings)).toEqual([
      'cannotTest S!A1 unsupportedFunction',
      'cannotTest S!A1 volatile',
    ]);
  });

  it('lists a dependent upstream mark after the own reasons of the same cell', () => {
    const m = model([sheet('S', [f('A1', 'RANK(1,C1:C3)'), f('B1', 'NOW()+A1')])]);
    expect(brief(run(m).findings)).toEqual([
      'cannotTest S!A1 unsupportedFunction',
      'cannotTest S!B1 volatile',
      'cannotTest S!B1 upstream',
    ]);
  });
});

describe('analyze: metadata comes from the loaded workbook', () => {
  it('returns the loaded cellKinds, sheetKeys and queries, and answers for an unannotated spill', () => {
    // The ROW()-dependent spill of loadWorkbook.test.ts: the model lists D3 only, the engine
    // reports D4 and D5 as part of the array.
    const m = model([
      sheet('S', [
        num('A1', 1),
        num('A2', 2),
        num('A3', 3),
        f('D3', 'FILTER($A$1:$A$3,$A$1:$A$3<=ROW())'),
      ]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      const result = analyze(loaded, m);
      expect(result.cellKinds).toBe(loaded.cellKinds);
      expect(result.sheetKeys).toBe(loaded.sheetKeys);
      expect(result.sheetKeys.get('s')).toBe('S');
      expect(result.cellKinds.get('S')).toEqual(loaded.cellKinds.get('S'));
      expect(result.cellKind('S', 'D4')).toBe('formula');
      expect(result.cellKind('S', 'D6')).toBeUndefined();
      expect(result.holdsArrayFormula('S', 'D5')).toBe(true);
      expect(result.holdsArrayFormula('S', 'D2')).toBe(false);
      // The mark analysis found the cells the model does not list.
      expect(brief(result.findings)).toEqual([
        'cannotTest S!D3 arrayFormula',
        'cannotTest S!D4 arrayFormula',
        'cannotTest S!D5 arrayFormula',
      ]);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('analyze: throws', () => {
  // A builder whose engine runs `onRead` for every cell value read.
  function reading(onRead: (address: EngineAddress) => void): EngineBuilder {
    return (sheets, config, builtIn) => {
      const engine = buildEngine(sheets, config, builtIn);
      return {
        ...engine,
        cellValue: (address): EngineValue => {
          onRead(address);
          return engine.cellValue(address);
        },
      };
    };
  }
  const cells = [f('A1', 'RANK(1,D1:D3)'), f('B1', 'RANK(2,D1:D3)'), f('C1', '1/0')];

  it('an ordinary throw while analyzing one cell leaves the other cells analyzed', () => {
    // The read at A1 (row 0, column 0) throws an ordinary error.
    const build = reading((a) => {
      if (a.row === 0 && a.col === 0) throw new Error('boom');
    });
    const result = run(model([sheet('S', cells)]), build);
    expect(brief(result.findings)).toEqual([
      'cannotTest S!B1 unsupportedFunction',
      'errorValue S!C1',
    ]);
  });

  it('an EngineFaultError from an engine read propagates unchanged', () => {
    const fault = new EngineFaultError('license');
    const build = reading((a) => {
      if (a.col === 1) throw fault;
    });
    expect(() => run(model([sheet('S', cells)]), build)).toThrow(fault);
  });

  it('a NetworkDisabledError from an engine read propagates unchanged', () => {
    const disabled = new NetworkDisabledError('fetch');
    const build = reading((a) => {
      if (a.col === 1) throw disabled;
    });
    expect(() => run(model([sheet('S', cells)]), build)).toThrow(disabled);
  });

  it('a fault from the engine read at an error-value cell propagates, not only from the mark pass', () => {
    // C1 is unmarked, so only the error pass and the mark pass read it. The mark pass reads every
    // formula cell first, so count reads and throw on the last one, which is the error pass.
    let reads = 0;
    const fault = new EngineFaultError('license');
    const build = reading((a) => {
      if (a.col === 2) {
        reads += 1;
        if (reads === 2) throw fault;
      }
    });
    expect(() => run(model([sheet('S', cells)]), build)).toThrow(fault);
    expect(reads).toBe(2);
  });
});
