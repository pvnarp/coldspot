import { describe, expect, it } from 'vitest';
import { ERROR_TYPE_TO_CODE, EngineFaultError, toCellResult } from './cellResult';
import { buildEngineConfig, supportedFunctionNames } from './config';
import {
  buildEngine,
  buildEngineForTests,
  convertRawResult,
  convertRawValue,
  EngineNameRefusedError,
  licenseErrorRawForTests,
  registeredFunctionNames,
} from './hyperformulaAdapter';
import type { EngineContent } from './hyperformulaAdapter';

function build(rows: EngineContent[][], date1904 = false): ReturnType<typeof buildEngine> {
  return buildEngine({ Sheet1: rows }, buildEngineConfig(date1904), []);
}

const A1 = { sheet: 0, row: 0, col: 0 };

// The next double above a positive finite number, from its bits.
function nextUp(value: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) + BigInt(1));
  return view.getFloat64(0);
}

describe('buildEngineConfig', () => {
  it('uses the gpl-v3 license key, the design limits and the threshold address mapping', () => {
    expect(buildEngineConfig(false)).toEqual({
      licenseKey: 'gpl-v3',
      maxRows: 1048576,
      maxColumns: 16384,
      addressMapping: { policy: 'threshold', threshold: 0.8 },
    });
  });

  it('adds the 1904 null date only when date1904 is set', () => {
    expect(buildEngineConfig(true)).toEqual({
      licenseKey: 'gpl-v3',
      maxRows: 1048576,
      maxColumns: 16384,
      addressMapping: { policy: 'threshold', threshold: 0.8 },
      nullDate: { year: 1904, month: 1, day: 1 },
    });
    expect('nullDate' in buildEngineConfig(false)).toBe(false);
  });

  it('observed: the adapter builds a DenseSparseChooseBasedOnThreshold of 0.8', () => {
    const engine = buildEngineForTests({ Sheet1: [[1]] }, buildEngineConfig(false), []);
    expect(engine.addressMappingChoice(0.79)).toBe('sparse');
    expect(engine.addressMappingChoice(0.81)).toBe('dense');
    engine.destroy();
  });

  // PR #28 review round 1, blocking 13: the exact boundary, and the strategy found by identity.
  it('PR #28 review round 1, blocking 13: a sheet exactly 0.8 full is sparse, the next number above is dense', () => {
    const engine = buildEngineForTests({ Sheet1: [[1]] }, buildEngineConfig(false), []);
    // PR #28 review round 2, nit: the true next double above 0.8. 0.8 + Number.EPSILON is two steps up.
    const next = nextUp(0.8);
    expect(next).toBeGreaterThan(0.8);
    expect(next).toBeLessThan(0.8 + Number.EPSILON);
    expect(engine.addressMappingChoice(0.8)).toBe('sparse');
    expect(engine.addressMappingChoice(next)).toBe('dense');
    expect(engine.addressMappingChoice(0)).toBe('sparse');
    expect(engine.addressMappingChoice(1)).toBe('dense');
    engine.destroy();
  });

  it('PR #28 review round 1, blocking 13: the production engine has no mapping probe', () => {
    const engine = build([[1]]);
    expect('addressMappingChoice' in engine).toBe(false);
    engine.destroy();
  });

  it('observed: a lone number at XFD1048576 builds, reads back and takes under 30000 ms', () => {
    const rows: EngineContent[][] = Array.from({ length: 1048576 }, () => []);
    const last: EngineContent[] = new Array<EngineContent>(16384).fill(null);
    last[16383] = 7;
    rows[1048575] = last;
    const started = performance.now();
    const engine = build(rows);
    const elapsed = performance.now() - started;
    process.stdout.write(`lone XFD1048576 cell build: ${elapsed.toFixed(0)} ms\n`);
    expect(engine.cellValue({ sheet: 0, row: 1048575, col: 16383 })).toBe(7);
    expect(elapsed).toBeLessThan(30000);
    engine.destroy();
  }, 60000);

  it('observed: DATE(2020,1,1) is 42369 in the 1904 system and 43831 in the 1900 system', () => {
    const e1904 = build([['=DATE(2020,1,1)']], true);
    const e1900 = build([['=DATE(2020,1,1)']], false);
    expect(e1904.cellValue(A1)).toBe(42369);
    expect(e1900.cellValue(A1)).toBe(43831);
  });
});

describe('supported function names', () => {
  it('observed: the real registry lists the lookup functions and not INDIRECT', () => {
    const registered = registeredFunctionNames();
    expect(registered).toContain('VLOOKUP');
    expect(registered).toContain('OFFSET');
    expect(registered).not.toContain('INDIRECT');
  });

  it('does not support INDIRECT or LOOKUP with the real registry', () => {
    const supported = supportedFunctionNames(registeredFunctionNames());
    expect(supported.has('INDIRECT')).toBe(false);
    expect(supported.has('LOOKUP')).toBe(false);
    expect(supported.has('VLOOKUP')).toBe(true);
    expect(supported.has('SUM')).toBe(true);
  });

  it('does not support LOOKUP even when a fake registry lists it, in any letter case', () => {
    const supported = supportedFunctionNames(['LOOKUP', 'lookup', 'SUM']);
    expect([...supported]).toEqual(['SUM']);
  });
});

describe('error code table', () => {
  it('has exactly the nine codes of the design', () => {
    expect(ERROR_TYPE_TO_CODE).toEqual({
      DIV_BY_ZERO: '#DIV/0!',
      NAME: '#NAME?',
      VALUE: '#VALUE!',
      NUM: '#NUM!',
      NA: '#N/A',
      REF: '#REF!',
      CYCLE: '#CYCLE!',
      SPILL: '#SPILL!',
      ERROR: '#ERROR!',
    });
  });

  it('observed: the engine reports these error types through the adapter', () => {
    const engine = build([
      ['=1/0', '=NOFUNC(1)', '=1+"a"', '=NA()', '=SQRT(-1)', '=1+', '=Nope!A1', '=H1', '=SUM(1,2)'],
    ]);
    const types = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((col) => engine.cellValue({ sheet: 0, row: 0, col }));
    expect(types.slice(0, 8)).toEqual([
      { errorType: 'DIV_BY_ZERO' },
      { errorType: 'NAME' },
      { errorType: 'VALUE' },
      { errorType: 'NA' },
      { errorType: 'NUM' },
      { errorType: 'ERROR' },
      { errorType: 'REF' },
      { errorType: 'CYCLE' },
    ]);
    expect(types[8]).toBe(3);
  });

  it('maps each observed engine value to its Coldspot code', () => {
    const engine = build([['=1/0', '=NOFUNC(1)', '=1+"a"', '=NA()', '=SQRT(-1)', '=1+', '=Nope!A1', '=H1']]);
    const codes = [0, 1, 2, 3, 4, 5, 6, 7].map((col) =>
      toCellResult(engine.cellValue({ sheet: 0, row: 0, col })),
    );
    expect(codes).toEqual([
      { kind: 'error', code: '#DIV/0!' },
      { kind: 'error', code: '#NAME?' },
      { kind: 'error', code: '#VALUE!' },
      { kind: 'error', code: '#N/A' },
      { kind: 'error', code: '#NUM!' },
      { kind: 'error', code: '#ERROR!' },
      { kind: 'error', code: '#REF!' },
      { kind: 'error', code: '#CYCLE!' },
    ]);
  });

  it('keeps the library message text out of the plain value', () => {
    const engine = build([['=NOFUNC(1)']]);
    expect(engine.cellValue(A1)).toEqual({ errorType: 'NAME' });
  });
});

describe('PR #28 review round 2, should fix 6: a license error is a fault where it is read', () => {
  function caught(run: () => unknown): unknown {
    try {
      run();
    } catch (error) {
      return error;
    }
    return undefined;
  }

  it('a scalar read of a #LIC! value throws the license EngineFaultError', () => {
    const error = caught(() => convertRawValue(licenseErrorRawForTests()));
    expect(error).toBeInstanceOf(EngineFaultError);
    expect((error as EngineFaultError).code).toBe('license');
  });

  it('a #LIC! element anywhere in a matrix throws the license EngineFaultError', () => {
    const error = caught(() => convertRawResult([[1, 2], [3, licenseErrorRawForTests()]]));
    expect(error).toBeInstanceOf(EngineFaultError);
    expect((error as EngineFaultError).code).toBe('license');
  });

  it('a standalone #LIC! result throws too, and other error types stay plain values', () => {
    expect(caught(() => convertRawResult(licenseErrorRawForTests()))).toBeInstanceOf(EngineFaultError);
    const engine = build([['=1/0']]);
    expect(engine.cellValue(A1)).toEqual({ errorType: 'DIV_BY_ZERO' });
  });
});

describe('PR #28 review round 2, should fix 5: the known refusals of addNamedExpression', () => {
  it('a taken name, an invalid name and a relative address are each an EngineNameRefusedError', () => {
    const engine = build([[1]]);
    engine.addNamedExpression('Rate', '=Sheet1!$A$1');
    expect(() => {
      engine.addNamedExpression('rate', '=Sheet1!$A$1');
    }).toThrow(EngineNameRefusedError);
    expect(() => {
      engine.addNamedExpression('1abc', '=Sheet1!$A$1');
    }).toThrow(EngineNameRefusedError);
    expect(() => {
      engine.addNamedExpression('Relative', '=Sheet1!A1');
    }).toThrow(EngineNameRefusedError);
  });

  it('any other error from the library is not a refusal: a scope that is no sheet propagates as it is', () => {
    const engine = build([[1]]);
    let caught: unknown;
    try {
      engine.addNamedExpression('Rate', '=Sheet1!$A$1', 99);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(EngineNameRefusedError);
  });
});

describe('toCellResult', () => {
  it('maps scalars to value results and null to an empty value', () => {
    expect(toCellResult(3)).toEqual({ kind: 'value', value: 3 });
    expect(toCellResult('x')).toEqual({ kind: 'value', value: 'x' });
    expect(toCellResult(false)).toEqual({ kind: 'value', value: false });
    expect(toCellResult(null)).toEqual({ kind: 'value', value: null });
  });

  it('treats a #LIC! value as an engine fault with the code license', () => {
    let caught: unknown;
    try {
      toCellResult({ errorType: 'LIC' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EngineFaultError);
    expect((caught as EngineFaultError).code).toBe('license');
    expect((caught as EngineFaultError).message).toBe('engine fault');
  });

  it('shows an unknown error type as #ERROR!, including names that sit on Object.prototype', () => {
    expect(toCellResult({ errorType: 'SOMETHING_NEW' })).toEqual({ kind: 'error', code: '#ERROR!' });
    expect(toCellResult({ errorType: 'toString' })).toEqual({ kind: 'error', code: '#ERROR!' });
  });
});

describe('adapter operations, observed on HyperFormula 3.5.0', () => {
  it('reads a stored name definition back and evaluates a standalone formula', () => {
    const engine = build([[5]]);
    engine.addNamedExpression('Rate', '=Sheet1!$A$1*2');
    expect(engine.namedExpressionFormula('Rate')).toBe('=Sheet1!$A$1*2');
    expect(engine.calculateFormula('=Rate+1', 0)).toBe(11);
    expect(engine.namedExpressionFormula('Missing')).toBeUndefined();
  });

  it('observed: a name added after the build is read back as an error text when it does not parse', () => {
    const engine = build([[1]]);
    engine.addNamedExpression('Broken', '=1+');
    expect(engine.namedExpressionFormula('Broken')).toBe('=#ERROR!');
  });

  it('refuses a name that is not valid, with a thrown error', () => {
    const engine = build([[1]]);
    expect(() => {
      engine.addNamedExpression('1abc', '=Sheet1!$A$1');
    }).toThrow();
  });

  it('writes in one batch and reads the serialized content back exactly', () => {
    const engine = build([[1, '=A1*2']]);
    engine.setCells([{ address: A1, content: 0.1 + 0.2 }]);
    expect(engine.cellSerialized(A1)).toBe(0.1 + 0.2);
    expect(engine.cellSerialized({ sheet: 0, row: 0, col: 1 })).toBe('=A1*2');
    engine.setCells([{ address: A1, content: null }]);
    expect(engine.cellSerialized(A1)).toBeNull();
  });

  it('reports dependents and precedents as plain nodes', () => {
    const engine = build([[1, '=A1+1', '=SUM(A1:B1)']]);
    const dependents = engine.dependents({ kind: 'cell', ...A1 });
    expect(dependents).toContainEqual({ kind: 'cell', sheet: 0, row: 0, col: 1 });
    const precedents = engine.precedents({ kind: 'cell', sheet: 0, row: 0, col: 2 });
    expect(precedents).toContainEqual({
      kind: 'range',
      start: { sheet: 0, row: 0, col: 0 },
      end: { sheet: 0, row: 0, col: 1 },
    });
    expect(structuredClone(dependents)).toEqual(dependents);
  });

  // Task 16.3 reads a lookup range through calculateFormula and checks its order.
  it('PR #28 review round 1, blocking 1: a sorted two-column range comes back as a matrix of values', () => {
    const engine = build([
      [1, 10],
      [2, 20],
      [3, 30],
    ]);
    expect(engine.calculateFormula('=A1:B3', 0)).toEqual({
      matrix: [
        [1, 10],
        [2, 20],
        [3, 30],
      ],
    });
  });

  it('PR #28 review round 1, blocking 1: matrix elements are converted one by one (errors, text, empty cells)', () => {
    const engine = build([['x', '=1/0'], [null, true]]);
    expect(engine.calculateFormula('=A1:B2', 0)).toEqual({
      matrix: [
        ['x', { errorType: 'DIV_BY_ZERO' }],
        [null, true],
      ],
    });
  });

  it('PR #28 review round 1, blocking 1: a single cell stays a scalar', () => {
    const engine = build([[4, 5]]);
    expect(engine.calculateFormula('=A1', 0)).toBe(4);
    expect(engine.calculateFormula('=A1:A1', 0)).toBe(4);
  });

  it('observed: sheet lookup ignores letter case and an unknown sheet gives undefined', () => {
    const engine = build([[1]]);
    expect(engine.sheetId('Sheet1')).toBe(0);
    expect(engine.sheetId('sheet1')).toBe(0);
    expect(engine.sheetId('Other')).toBeUndefined();
  });
});
