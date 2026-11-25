import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellResult, ScalarValue, ScenarioOutcome, ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { NetworkDisabledError } from '../worker/lockdown';
import { analyze } from './analyze';
import type { EngineAddress, EngineContent, EngineInstance } from './hyperformulaAdapter';
import { EngineFaultError } from './engineFault';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';
import { runScenario } from './scenario';
import type { ScenarioTarget } from './scenario';
import { ScenarioRejectedError } from './validateRequest';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function text(address: string, value: string): CellModel {
  return { address, kind: 'constant', value: { type: 'text', value } };
}
function typedError(address: string, code: '#N/A'): CellModel {
  return { address, kind: 'constant', value: { type: 'error', code } };
}
function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}

// Sheet1: A1 and A2 are number constants, B1 sums them, C1 is volatile, D1 is volatile and reads
// C1, E1 reads C1 only, F1 divides by zero, G1 is empty, H1 holds 0.1 + 0.2, I1 a high-precision
// number, J1 a typed #N/A and K1 the text "#N/A". Loop: A1 and B1 form a cycle, C1 reads A1, D1
// hides it behind IFERROR with 0, E1 with NA().
const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('A1', 1),
        num('A2', 2),
        f('B1', 'A1+A2'),
        f('C1', 'NOW()'),
        f('D1', 'NOW()+C1'),
        f('E1', 'C1+1'),
        f('F1', '1/0'),
        num('H1', 0.30000000000000004),
        num('I1', 1.2345678901234567),
        typedError('J1', '#N/A'),
        text('K1', '#N/A'),
      ],
    },
    {
      name: 'Loop',
      visibility: 'visible',
      cells: [
        f('A1', 'B1'),
        f('B1', 'A1'),
        f('C1', 'A1+1'),
        f('D1', 'IFERROR(A1,0)'),
        f('E1', 'IFERROR(A1,NA())'),
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const loadedList: LoadedWorkbook[] = [];
function setup(): { loaded: LoadedWorkbook; marks: ReturnType<typeof analyze>['marks'] } {
  const loaded = loadWorkbook(MODEL);
  loadedList.push(loaded);
  return { loaded, marks: analyze(loaded, MODEL).marks };
}
afterEach(() => {
  for (const loaded of loadedList.splice(0)) loaded.engine.destroy();
});

function out(sheet: string, address: string): { sheet: string; address: string } {
  return { sheet, address };
}
function put(sheet: string, address: string, value: ScalarValue): ScenarioRequest['inputs'][number] {
  return { sheet, address, value };
}
function value(v: ScalarValue): CellResult {
  return { kind: 'value', value: v };
}

// A fake engine: the real engine with some members replaced. `setCells` calls are counted.
function fake(loaded: LoadedWorkbook, over: Partial<EngineInstance>): ScenarioTarget {
  return { ...loaded, engine: { ...loaded.engine, ...over } };
}

function faultOf(run: () => unknown): EngineFaultError {
  try {
    run();
  } catch (error) {
    if (error instanceof EngineFaultError) return error;
    throw error;
  }
  throw new Error('expected an engine fault');
}

describe('runScenario: results', () => {
  it('follows the listed outputs, repeats included (7.6)', () => {
    const { loaded, marks } = setup();
    const outcome = runScenario(loaded, marks, {
      inputs: [put('Sheet1', 'A1', 10)],
      outputs: [out('Sheet1', 'B1'), out('sheet1', 'a1'), out('Sheet1', 'B1'), out('Sheet1', 'A2')],
    });
    expect(outcome.results).toEqual([value(12), value(10), value(12), value(2)]);
  });

  it('echoes an assigned value as given, with the same type (7.7)', () => {
    const { loaded, marks } = setup();
    const assigned: ScalarValue[] = ['TRUE', '=1+1', '#N/A', '', null, 0.30000000000000004, 1e-300, 'x', true];
    for (const v of assigned) {
      const outcome = runScenario(loaded, marks, {
        inputs: [put('Sheet1', 'A1', v)],
        outputs: [out('Sheet1', 'A1')],
      });
      expect(outcome.results).toEqual([value(v)]);
    }
  });

  it('returns the load-time results for an empty input list (7.5)', () => {
    const { loaded, marks } = setup();
    const outcome = runScenario(loaded, marks, {
      inputs: [],
      outputs: [out('Sheet1', 'B1'), out('Sheet1', 'F1'), out('Sheet1', 'G1'), out('Sheet1', 'H1')],
    });
    expect(outcome.results).toEqual([
      value(3),
      { kind: 'error', code: '#DIV/0!' },
      value(null),
      value(0.3),
    ]);
  });

  it('returns cannotTest with every reason in the order of 9.2 for a marked output (9.4, 9.5)', () => {
    const { loaded, marks } = setup();
    const outcome = runScenario(loaded, marks, {
      inputs: [],
      outputs: [out('Sheet1', 'C1'), out('Sheet1', 'D1'), out('Sheet1', 'E1')],
    });
    expect(outcome.results).toEqual([
      { kind: 'cannotTest', reasons: [{ type: 'volatile', functions: ['NOW'] }] },
      {
        kind: 'cannotTest',
        reasons: [
          { type: 'volatile', functions: ['NOW'] },
          { type: 'upstream', upstream: { sheet: 'Sheet1', address: 'C1' } },
        ],
      },
      { kind: 'cannotTest', reasons: [{ type: 'upstream', upstream: { sheet: 'Sheet1', address: 'C1' } }] },
    ]);
  });

  it('returns the code for an unmarked error and reads a cycle as #CYCLE! (10.2, 10.4)', () => {
    const { loaded, marks } = setup();
    const outcome = runScenario(loaded, marks, {
      inputs: [],
      outputs: [
        out('Sheet1', 'F1'),
        out('Loop', 'A1'),
        out('Loop', 'B1'),
        out('Loop', 'C1'),
        out('Loop', 'D1'),
        out('Loop', 'E1'),
      ],
    });
    expect(outcome.results).toEqual([
      { kind: 'error', code: '#DIV/0!' },
      { kind: 'error', code: '#CYCLE!' },
      { kind: 'error', code: '#CYCLE!' },
      { kind: 'error', code: '#CYCLE!' },
      value(0),
      { kind: 'error', code: '#N/A' },
    ]);
  });

  it('gives a finite run duration that is not negative (7.8)', () => {
    const { loaded, marks } = setup();
    const outcome: ScenarioOutcome = runScenario(loaded, marks, { inputs: [], outputs: [] });
    expect(Number.isFinite(outcome.runDurationMs)).toBe(true);
    expect(outcome.runDurationMs).toBeGreaterThanOrEqual(0);
  });

  it('leaves the workbook as loaded after a run', () => {
    const { loaded, marks } = setup();
    const request = { inputs: [], outputs: [out('Sheet1', 'A1'), out('Sheet1', 'B1')] };
    const before = runScenario(loaded, marks, request).results;
    runScenario(loaded, marks, {
      inputs: [put('Sheet1', 'A1', 50), put('Sheet1', 'A2', null)],
      outputs: [out('Sheet1', 'B1')],
    });
    expect(runScenario(loaded, marks, request).results).toEqual(before);
  });

  it('rejects an invalid request and writes nothing', () => {
    const { loaded, marks } = setup();
    let writes = 0;
    const target = fake(loaded, {
      setCells: (w) => {
        writes += 1;
        loaded.engine.setCells(w);
      },
    });
    expect(() =>
      runScenario(target, marks, { inputs: [put('Sheet1', 'B1', 1)], outputs: [] }),
    ).toThrow(ScenarioRejectedError);
    expect(writes).toBe(0);
  });
});

describe('runScenario: failed runs (7.9)', () => {
  const request: ScenarioRequest = {
    inputs: [put('Sheet1', 'A1', 5)],
    outputs: [out('Sheet1', 'B1')],
  };

  it('raises restore_exception when the restore batch throws', () => {
    const { loaded, marks } = setup();
    let calls = 0;
    const target = fake(loaded, {
      setCells: (w) => {
        calls += 1;
        if (calls === 2) throw new Error('LIBRARYTEXT');
        loaded.engine.setCells(w);
      },
    });
    const fault = faultOf(() => runScenario(target, marks, request));
    expect(fault.code).toBe('restore_exception');
    expect(fault.message).toBe('engine fault');
  });

  it('raises restore_exception when the read-back differs', () => {
    const { loaded, marks } = setup();
    let calls = 0;
    const target = fake(loaded, {
      setCells: (w) => {
        calls += 1;
        loaded.engine.setCells(w);
        if (calls === 2) {
          const first = w[0];
          if (first !== undefined) loaded.engine.setCells([{ address: first.address, content: 999 }]);
        }
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('restore_exception');
  });

  it('raises restore_exception when the verification read throws', () => {
    const { loaded, marks } = setup();
    const target = fake(loaded, {
      cellSerialized: () => {
        throw new Error('LIBRARYTEXT');
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('restore_exception');
  });

  it.each([
    ['a high-precision sum', 'Sheet1', 'H1', 0.30000000000000004],
    ['a high-precision number', 'Sheet1', 'I1', 1.2345678901234567],
    ['a typed #N/A constant', 'Sheet1', 'J1', '#N/A'],
    ['the text "#N/A"', 'Sheet1', 'K1', "'#N/A"],
  ])('does not report a correct restore of %s', (_name, sheet, address, loadTime) => {
    const { loaded, marks } = setup();
    expect(loaded.loadContent.get(sheet)?.get(address)).toBe(loadTime);
    const outcome = runScenario(loaded, marks, {
      inputs: [put(sheet, address, 42)],
      outputs: [out(sheet, address)],
    });
    expect(outcome.results).toEqual([value(42)]);
    const at: EngineAddress = { sheet: loaded.engine.sheetId(sheet) ?? -1, row: 0, col: address.charCodeAt(0) - 65 };
    expect(loaded.engine.cellSerialized(at)).toBe(loadTime);
  });

  it('raises run_exception after the restore ran when writing throws', () => {
    const { loaded, marks } = setup();
    const written: EngineContent[] = [];
    let calls = 0;
    const target = fake(loaded, {
      setCells: (w) => {
        calls += 1;
        for (const entry of w) written.push(entry.content);
        if (calls === 1) throw new Error('LIBRARYTEXT');
        loaded.engine.setCells(w);
      },
    });
    const fault = faultOf(() => runScenario(target, marks, request));
    expect(fault.code).toBe('run_exception');
    expect(fault.message).not.toContain('LIBRARYTEXT');
    expect(calls).toBe(2);
    expect(written).toEqual([5, 1]);
  });

  // PR #30 review round 1, should fix 2: input resolution is part of the run, so a throw there is
  // a fault with no library text, like a throw while writing or reading.
  it('raises run_exception with no library text when resolving an input throws', () => {
    const { loaded, marks } = setup();
    let writes = 0;
    const target = fake(loaded, {
      sheetId: () => {
        throw new Error('LIBRARYTEXT');
      },
      setCells: (w) => {
        writes += 1;
        loaded.engine.setCells(w);
      },
    });
    const fault = faultOf(() => runScenario(target, marks, request));
    expect(fault.code).toBe('run_exception');
    expect(fault.message).not.toContain('LIBRARYTEXT');
    expect(writes).toBe(0);
  });

  // PR #30 review round 1, should fix 2: a write batch that applied its first write and then threw
  // is restored in full.
  it('restores every input when the write batch throws after applying part of it', () => {
    const { loaded, marks } = setup();
    let calls = 0;
    const target = fake(loaded, {
      setCells: (w) => {
        calls += 1;
        if (calls === 1) {
          loaded.engine.setCells(w.slice(0, 1));
          throw new Error('LIBRARYTEXT');
        }
        loaded.engine.setCells(w);
      },
    });
    const twoInputs: ScenarioRequest = {
      inputs: [put('Sheet1', 'A1', 5), put('Sheet1', 'A2', 7)],
      outputs: [out('Sheet1', 'B1')],
    };
    const sheet = loaded.engine.sheetId('Sheet1') ?? -1;
    expect(faultOf(() => runScenario(target, marks, twoInputs)).code).toBe('run_exception');
    expect(calls).toBe(2);
    expect(loaded.engine.cellSerialized({ sheet, row: 0, col: 0 })).toBe(1);
    expect(loaded.engine.cellSerialized({ sheet, row: 1, col: 0 })).toBe(2);
    expect(loaded.engine.cellValue({ sheet, row: 0, col: 1 })).toBe(3);
  });

  // PR #30 review round 2, should fix 1: the first clock read and the live array query of
  // validation are inside the fault boundary, and a rejection still passes through as a rejection.
  it('raises run_exception with no library text when the first clock read throws', () => {
    const { loaded, marks } = setup();
    const spy = vi.spyOn(performance, 'now').mockImplementationOnce(() => {
      throw new Error('LIBRARYTEXT');
    });
    try {
      const fault = faultOf(() => runScenario(loaded, marks, request));
      expect(fault.code).toBe('run_exception');
      expect(fault.message).not.toContain('LIBRARYTEXT');
    } finally {
      spy.mockRestore();
    }
  });

  it('raises run_exception with no library text when validation reads the engine and it throws', () => {
    const { loaded, marks } = setup();
    const target: ScenarioTarget = {
      ...loaded,
      cellKind: () => {
        throw new Error('LIBRARYTEXT');
      },
    };
    const fault = faultOf(() => runScenario(target, marks, request));
    expect(fault.code).toBe('run_exception');
    expect(fault.message).not.toContain('LIBRARYTEXT');
  });

  it('keeps network_disabled when validation reads the engine and a network call is made', () => {
    const { loaded, marks } = setup();
    const target: ScenarioTarget = {
      ...loaded,
      cellKind: () => {
        throw new NetworkDisabledError('fetch');
      },
    };
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('network_disabled');
  });

  it('raises run_exception when reading throws', () => {
    const { loaded, marks } = setup();
    const target = fake(loaded, {
      cellValue: () => {
        throw new Error('LIBRARYTEXT');
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('run_exception');
  });

  it('raises network_disabled when a network call is made while writing', () => {
    const { loaded, marks } = setup();
    let calls = 0;
    const target = fake(loaded, {
      setCells: (w) => {
        calls += 1;
        if (calls === 1) throw new NetworkDisabledError('fetch');
        loaded.engine.setCells(w);
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('network_disabled');
  });

  // PR #31 review round 1, blocking 1: the run wraps any other throw as run_exception, so the
  // host never saw the allocation failure. The message is matched, never copied.
  it('keeps out_of_memory when a write fails to allocate and the restore succeeds', () => {
    const { loaded, marks } = setup();
    let calls = 0;
    const target = fake(loaded, {
      setCells: (w) => {
        calls += 1;
        if (calls === 1) throw new RangeError('Invalid array length LIBRARYTEXT');
        loaded.engine.setCells(w);
      },
    });
    const fault = faultOf(() => runScenario(target, marks, request));
    expect(fault.code).toBe('out_of_memory');
    expect(fault.message).not.toContain('LIBRARYTEXT');
  });

  it('a RangeError that is not an allocation failure stays run_exception', () => {
    const { loaded, marks } = setup();
    const target = fake(loaded, {
      cellValue: () => {
        throw new RangeError('Maximum call stack size exceeded');
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('run_exception');
  });

  it('a failed restore after an allocation failure is restore_exception', () => {
    const { loaded, marks } = setup();
    const target = fake(loaded, {
      setCells: () => {
        throw new RangeError('Invalid array length');
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('restore_exception');
  });

  it('raises network_disabled when a network call is made while reading', () => {
    const { loaded, marks } = setup();
    const target = fake(loaded, {
      cellValue: () => {
        throw new NetworkDisabledError('XMLHttpRequest');
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('network_disabled');
  });

  it('keeps the license cause of a read', () => {
    const { loaded, marks } = setup();
    const target = fake(loaded, {
      cellValue: () => {
        throw new EngineFaultError('license');
      },
    });
    expect(faultOf(() => runScenario(target, marks, request)).code).toBe('license');
  });

  it('raises restore_exception when writing throws and the restore fails too', () => {
    const { loaded, marks } = setup();
    const target = fake(loaded, {
      setCells: () => {
        throw new Error('LIBRARYTEXT');
      },
    });
    const fault = faultOf(() => runScenario(target, marks, request));
    expect(fault.code).toBe('restore_exception');
    expect(fault.message).toBe('engine fault');
  });
});
