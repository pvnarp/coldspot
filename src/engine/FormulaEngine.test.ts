import { afterEach, describe, expect, it } from 'vitest';
import type { Finding } from '../model/findings';
import { externalLinkFinding, macrosFinding, pivotTableFinding } from '../model/findings';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FormulaEngine } from './FormulaEngine';
import { analyze as realAnalyze } from './analyze';
import { EngineFaultError } from './engineFault';
import { buildEngine } from './hyperformulaAdapter';
import type { EngineInstance } from './hyperformulaAdapter';
import type { EngineBuilder } from './loadWorkbook';
import { thrownBy } from '../testing/analysisFixtures';
import { ScenarioRejectedError } from './validateRequest';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}
function book(fileName: string, cells: CellModel[], sheetName = 'Sheet1'): WorkbookModel {
  return {
    fileName,
    date1904: false,
    sheets: [{ name: sheetName, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}

// Builds real engines, remembers each one and counts its destroy calls.
interface Tracked {
  engine: EngineInstance;
  destroyed: number;
}
const tracked: Tracked[] = [];
function trackingBuilder(wrap?: (engine: EngineInstance) => EngineInstance): EngineBuilder {
  return (sheets, config, names) => {
    const real = buildEngine(sheets, config, names);
    const entry: Tracked = { engine: real, destroyed: 0 };
    const original = real.destroy;
    const counted: EngineInstance = {
      ...real,
      destroy: () => {
        entry.destroyed += 1;
        original();
      },
    };
    tracked.push(entry);
    return wrap === undefined ? counted : wrap(counted);
  };
}
afterEach(() => {
  for (const entry of tracked.splice(0)) {
    if (entry.destroyed === 0) entry.engine.destroy();
  }
});

const A = book('a.xlsx', [num('A1', 1), f('B1', 'A1+1'), f('C1', '_xlfn.XLOOKUP(1,A1:A1,A1:A1)')]);
const B = book('b.xlsx', [num('A1', 10), f('B1', 'A1*2')], 'Other');

function request(sheet: string, address: string): { inputs: []; outputs: { sheet: string; address: string }[] } {
  return { inputs: [], outputs: [{ sheet, address }] };
}

describe('FormulaEngine.load', () => {
  it('returns the summary and the Findings, with the notices passed in after them', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    const notice: Finding = macrosFinding();
    const outcome = engine.load(book('n.xlsx', [num('A1', 1), f('B1', 'NOW()')]), [notice]);
    if (outcome.status !== 'loaded') throw new Error('expected loaded');
    expect(outcome.summary).toEqual({
      fileName: 'n.xlsx',
      sheets: [{ name: 'Sheet1', visibility: 'visible', formulaCellCount: 1 }],
    });
    expect(outcome.findings.map((x) => x.kind)).toEqual(['cannotTest', 'outOfScope']);
    expect(outcome.findings[1]).toBe(notice);
  });

  // PR #30 review round 1, blocking 1: the notices follow the Finding order of the design (analyze
  // step 6), not the order the importer produced them in. A notice with no sheet comes before
  // every sheet notice, and sheet notices follow the tab order.
  it('puts the notices in the Finding order: workbook notices first, then sheet notices by tab', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    const model: WorkbookModel = {
      fileName: 'p.xlsx',
      date1904: false,
      sheets: [
        { name: 'First', visibility: 'visible', cells: [num('A1', 1), f('B1', 'NOW()')] },
        { name: 'Second', visibility: 'visible', cells: [num('A1', 1)] },
      ],
      names: [],
      externalLinks: [],
    };
    // The order inspectPackage produces: macros, pivot tables by part, then the link notice.
    const notices = [macrosFinding(), pivotTableFinding('Second'), pivotTableFinding('First'), externalLinkFinding()];
    const outcome = engine.load(model, notices);
    if (outcome.status !== 'loaded') throw new Error('expected loaded');
    expect(outcome.findings[0]?.kind).toBe('cannotTest');
    expect(outcome.findings.slice(1)).toEqual([
      macrosFinding(),
      externalLinkFinding(),
      pivotTableFinding('First'),
      pivotTableFinding('Second'),
    ]);
  });

  it('replaces the old workbook and its Findings on a clean load, and destroys the old instance', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    const first = engine.load(book('a.xlsx', [num('A1', 1), f('B1', 'NOW()')]));
    const second = engine.load(B);
    if (first.status !== 'loaded' || second.status !== 'loaded') throw new Error('expected loaded');
    expect(first.findings).toHaveLength(1);
    expect(second.findings).toEqual([]);
    expect(second.summary.fileName).toBe('b.xlsx');
    expect(tracked.map((t) => t.destroyed)).toEqual([1, 0]);
    expect(engine.run(request('Other', 'B1')).results).toEqual([{ kind: 'value', value: 20 }]);
    expect(() => engine.run(request('Sheet1', 'A1'))).toThrow(ScenarioRejectedError);
  });

  it('on a partial load keeps the active workbook usable and unchanged, and builds nothing', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    engine.load(A);
    const built = tracked.length;
    const bad: WorkbookModel = {
      fileName: 'bad.xlsx',
      date1904: false,
      sheets: [
        { name: 'Data', visibility: 'visible', cells: [num('A1', 1)] },
        { name: 'DATA', visibility: 'visible', cells: [num('A1', 2)] },
      ],
      names: [],
      externalLinks: [],
    };
    const outcome = engine.load(bad);
    expect(outcome.status).toBe('partial');
    if (outcome.status !== 'partial') return;
    expect(outcome.partialLoad.fileName).toBe('bad.xlsx');
    expect(outcome.partialLoad.failedSheets).toEqual([
      { name: 'Data', reason: 'duplicate_name' },
      { name: 'DATA', reason: 'duplicate_name' },
    ]);
    expect(tracked).toHaveLength(built);
    expect(tracked[0]?.destroyed).toBe(0);
    expect(engine.run(request('Sheet1', 'B1')).results).toEqual([{ kind: 'value', value: 2 }]);
    expect(engine.formulaTextOf('Sheet1', 'B1')).toBe('A1+1');
  });

  it('on a throwing analysis destroys the candidate, keeps the active workbook and rethrows', () => {
    let failNext = false;
    const engine = new FormulaEngine({
      build: trackingBuilder(),
      analyze: (loaded, model) => {
        if (failNext) throw new Error('analysis broke');
        return realAnalyze(loaded, model);
      },
    });
    engine.load(A);
    failNext = true;
    expect(() => engine.load(B)).toThrow('analysis broke');
    expect(tracked.map((t) => t.destroyed)).toEqual([0, 1]);
    expect(engine.run(request('Sheet1', 'B1')).results).toEqual([{ kind: 'value', value: 2 }]);
    expect(engine.formulaTextOf('Sheet1', 'B1')).toBe('A1+1');
    expect(engine.formulaTextOf('Other', 'B1')).toBeUndefined();
  });

  // PR #30 review round 1, should fix 1 (load step 7): the old instance is destroyed before the
  // candidate is made active, so a throw there leaves the old workbook active and destroys the
  // candidate.
  it('when destroying the old instance throws, keeps the old workbook active and destroys the candidate', () => {
    let builds = 0;
    const engine = new FormulaEngine({
      build: trackingBuilder((real) => {
        builds += 1;
        if (builds !== 1) return real;
        return {
          ...real,
          destroy: () => {
            throw new Error('destroy broke');
          },
        };
      }),
    });
    engine.load(A);
    expect(() => engine.load(B)).toThrow('destroy broke');
    expect(tracked[1]?.destroyed).toBe(1);
    expect(engine.run(request('Sheet1', 'B1')).results).toEqual([{ kind: 'value', value: 2 }]);
    expect(engine.formulaTextOf('Sheet1', 'B1')).toBe('A1+1');
    expect(engine.formulaTextOf('Other', 'B1')).toBeUndefined();
  });

  // PR #32 review round 1, should fix 4: a destroy that releases the old instance and then throws
  // leaves no usable workbook. The facade must not keep running on it: a run is the no_workbook
  // rejection, not a call into a destroyed engine.
  it('when destroying the old instance releases it and then throws, a run answers no_workbook', () => {
    let builds = 0;
    const engine = new FormulaEngine({
      build: trackingBuilder((real) => {
        builds += 1;
        if (builds !== 1) return real;
        return {
          ...real,
          destroy: () => {
            real.destroy();
            throw new Error('destroy broke after releasing');
          },
        };
      }),
    });
    engine.load(A);
    expect(() => engine.load(B)).toThrow('destroy broke after releasing');
    expect(tracked.map((t) => t.destroyed)).toEqual([1, 1]);
    const rejection = thrownBy(() => engine.run(request('Sheet1', 'B1')));
    expect(rejection).toBeInstanceOf(ScenarioRejectedError);
    expect((rejection as ScenarioRejectedError).rejection).toEqual({ code: 'no_workbook' });
    expect(engine.formulaTextOf('Sheet1', 'B1')).toBeUndefined();
  });

  // Owner decision "Sheet-scoped names with OFFSET" (2026-11-25, design `load` steps 3 and 5): the
  // cell is built empty and written after the names, so the load succeeds with the right values.
  it('loads a formula that uses a sheet-scoped name and calls OFFSET, with its dependents', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    const model: WorkbookModel = {
      fileName: 'scoped.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'Sheet1',
          visibility: 'visible',
          cells: [num('A1', 1), num('A2', 2), num('A3', 3), f('D1', 'rate+offset(A1,1,0)'), f('E1', 'D1*2'), f('D2', 'OFFSET(D1,0,0)*Rate')],
        },
        { name: 'Other', visibility: 'visible', cells: [f('A1', 'Rate+OFFSET(Sheet1!A1,1,0)')] },
      ],
      names: [
        { name: 'Rate', scope: 'Sheet1', reference: '5' },
        { name: 'Rate', scope: null, reference: '100' },
      ],
      externalLinks: [],
    };
    expect(engine.load(model).status).toBe('loaded');
    expect(engine.formulaTextOf('Sheet1', 'D1')).toBe('rate+offset(A1,1,0)');
    expect(
      engine.run({
        inputs: [],
        outputs: [
          { sheet: 'Sheet1', address: 'D1' },
          { sheet: 'Sheet1', address: 'E1' },
          { sheet: 'Sheet1', address: 'D2' },
          { sheet: 'Other', address: 'A1' },
        ],
      }).results,
    ).toEqual([
      { kind: 'value', value: 7 },
      { kind: 'value', value: 14 },
      { kind: 'value', value: 35 },
      { kind: 'value', value: 102 },
    ]);
    // A run that changes A2 recomputes the deferred cell and its dependent.
    expect(
      engine.run({
        inputs: [{ sheet: 'Sheet1', address: 'A2', value: 10 }],
        outputs: [{ sheet: 'Sheet1', address: 'E1' }],
      }).results,
    ).toEqual([{ kind: 'value', value: 30 }]);
  });

  // Owner decision "Cyclic spill read as an array" (2026-11-25), task 17.6: the library throws while
  // building, so the load throws for the host to map to load_exception, and nothing changes.
  it('a spill over its own range read as an array throws on load and keeps the active workbook', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    engine.load(A);
    const cyclic = book('cyclic.xlsx', [f('A1', '_xlfn._xlws.SORT(A1:A3)'), f('B15', 'A1:OFFSET(A1,2,0)')], 'Other');
    expect(() => engine.load(cyclic)).toThrow();
    expect(tracked).toHaveLength(1);
    expect(tracked[0]?.destroyed).toBe(0);
    expect(engine.run(request('Sheet1', 'B1')).results).toEqual([{ kind: 'value', value: 2 }]);
    expect(engine.formulaTextOf('Sheet1', 'B1')).toBe('A1+1');
    expect(engine.formulaTextOf('Other', 'A1')).toBeUndefined();
  });
});

describe('FormulaEngine.run', () => {
  it('with no workbook throws the no_workbook rejection with no entries (8.5)', () => {
    const engine = new FormulaEngine();
    let caught: unknown;
    try {
      engine.run({ inputs: [{ sheet: 1 as never, address: 'x', value: 1 }], outputs: [] });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ScenarioRejectedError);
    expect((caught as ScenarioRejectedError).rejection).toEqual({ code: 'no_workbook' });
  });

  it('runs a scenario and leaves the workbook as loaded', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    engine.load(A);
    const outcome = engine.run({
      inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }],
      outputs: [{ sheet: 'Sheet1', address: 'B1' }],
    });
    expect(outcome.results).toEqual([{ kind: 'value', value: 6 }]);
    expect(engine.run(request('Sheet1', 'B1')).results).toEqual([{ kind: 'value', value: 2 }]);
  });

  it('raises the restore_exception fault through the facade and returns nothing (7.9)', () => {
    // The restore batch is the second setCells call of the run; it throws.
    let calls = 0;
    const engine = new FormulaEngine({
      build: trackingBuilder((real) => ({
        ...real,
        setCells: (writes) => {
          calls += 1;
          if (calls === 2) throw new Error('restore broke');
          real.setCells(writes);
        },
      })),
    });
    engine.load(A);
    calls = 0;
    let caught: unknown;
    let outcome: unknown;
    try {
      outcome = engine.run({
        inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }],
        outputs: [{ sheet: 'Sheet1', address: 'B1' }],
      });
    } catch (error) {
      caught = error;
    }
    expect(outcome).toBeUndefined();
    expect(caught).toBeInstanceOf(EngineFaultError);
    expect((caught as EngineFaultError).code).toBe('restore_exception');
    expect(caught).not.toBeInstanceOf(ScenarioRejectedError);
  });
});

describe('FormulaEngine.formulaTextOf', () => {
  it('answers the model text, not the engine text, and undefined for anything else (4.5)', () => {
    const engine = new FormulaEngine({ build: trackingBuilder() });
    expect(engine.formulaTextOf('Sheet1', 'B1')).toBeUndefined();
    engine.load(A);
    expect(engine.formulaTextOf('Sheet1', 'C1')).toBe('_xlfn.XLOOKUP(1,A1:A1,A1:A1)');
    expect(engine.formulaTextOf('sheet1', '$b$1')).toBe('A1+1');
    expect(engine.formulaTextOf('Sheet1', 'A1')).toBeUndefined();
    expect(engine.formulaTextOf('Nope', 'B1')).toBeUndefined();
    expect(engine.formulaTextOf('Sheet1', 'B1:B2')).toBeUndefined();
  });
});

// PR #31 review round 3, should fix 2: load step 7 destroys the candidate and rethrows the failure.
// A destroy that also throws must not replace that failure, or the host reports load_exception for
// an allocation failure.
describe('FormulaEngine.load: a failed cleanup keeps the original failure', () => {
  const cleanupThrows = (engine: EngineInstance): EngineInstance => ({
    ...engine,
    destroy: () => {
      engine.destroy();
      throw new Error('cleanup');
    },
  });

  it('an allocation failure in the analysis is rethrown, and the candidate is still destroyed', () => {
    const failure = new RangeError('Invalid array length');
    const engine = new FormulaEngine({
      build: trackingBuilder(cleanupThrows),
      analyze: () => {
        throw failure;
      },
    });
    expect(thrownBy(() => engine.load(A, []))).toBe(failure);
    expect(tracked.map((entry) => entry.destroyed)).toEqual([1]);
  });

  it('an allocation failure while adding the names is rethrown, and the candidate is still destroyed', () => {
    const failure = new RangeError('Invalid array length');
    const engine = new FormulaEngine({
      build: trackingBuilder((counted) =>
        cleanupThrows({
          ...counted,
          addNamedExpression: () => {
            throw failure;
          },
        }),
      ),
    });
    const named: WorkbookModel = { ...A, names: [{ name: 'Rate', scope: null, reference: 'Sheet1!$A$1' }] };
    expect(thrownBy(() => engine.load(named, []))).toBe(failure);
    expect(tracked.map((entry) => entry.destroyed)).toEqual([1]);
  });
});
