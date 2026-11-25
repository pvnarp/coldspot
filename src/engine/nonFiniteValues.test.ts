import { describe, expect, it } from 'vitest';
import { isPlainData } from '../model/isPlainData';
import type { CellModel } from '../model/workbook';
import { toCellResult } from './cellResult';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';

const NUM_ERROR = { kind: 'error', code: '#NUM!' } as const;

function load(cells: CellModel[]): LoadedWorkbook {
  return loadWorkbook({
    fileName: 'x.xlsx',
    date1904: false,
    sheets: [{ name: 'S', visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  });
}

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}

function formula(address: string, text: string): CellModel {
  return { address, kind: 'formula', formula: text };
}

function resultAt(loaded: LoadedWorkbook, row: number, col: number): unknown {
  return toCellResult(loaded.engine.cellValue({ sheet: 0, row, col }));
}

// HyperFormula 3.5.0 reads a finite stored number below about 1e-290 as NaN and 1.7976931348623157e308
// as Infinity (loadObservations.test.ts). A non-finite number is not plain data, so it becomes #NUM!.
describe('PR #28 review round 1, blocking 3: a non-finite engine number is the error #NUM!', () => {
  it('turns a non-finite number into the #NUM! error result', () => {
    for (const value of [Number.NaN, Infinity, -Infinity]) {
      expect(toCellResult(value)).toEqual(NUM_ERROR);
    }
  });

  it('leaves an ordinary number, zero, text, a boolean and an empty cell unchanged', () => {
    expect(toCellResult(3.5)).toEqual({ kind: 'value', value: 3.5 });
    expect(toCellResult(0)).toEqual({ kind: 'value', value: 0 });
    expect(toCellResult(-1e-100)).toEqual({ kind: 'value', value: -1e-100 });
    expect(toCellResult('x')).toEqual({ kind: 'value', value: 'x' });
    expect(toCellResult(true)).toEqual({ kind: 'value', value: true });
    expect(toCellResult(null)).toEqual({ kind: 'value', value: null });
  });

  it('reads the constants 1e-300 and Number.MAX_VALUE back as the #NUM! error result', () => {
    const loaded = load([num('A1', 1e-300), num('A2', Number.MAX_VALUE), num('A3', 2)]);
    const results = [0, 1, 2].map((row) => resultAt(loaded, row, 0));
    expect(results).toEqual([NUM_ERROR, NUM_ERROR, { kind: 'value', value: 2 }]);
    expect(results.every(isPlainData)).toBe(true);
    loaded.engine.destroy();
  });

  it('gives #NUM! for a formula over each of those constants', () => {
    const loaded = load([
      num('A1', 1e-300),
      num('A2', Number.MAX_VALUE),
      formula('B1', 'A1'),
      formula('B2', 'A2'),
      formula('B3', 'A1*1'),
    ]);
    const results = [0, 1, 2].map((row) => resultAt(loaded, row, 1));
    expect(results).toEqual([NUM_ERROR, NUM_ERROR, NUM_ERROR]);
    expect(results.every(isPlainData)).toBe(true);
    loaded.engine.destroy();
  });

  it('converts each element of a calculateFormula matrix', () => {
    const loaded = load([num('A1', 1e-300), num('A2', 7), num('B1', Number.MAX_VALUE), num('B2', 8)]);
    const result = loaded.engine.calculateFormula('=A1:B2', 0);
    expect(typeof result === 'object' && result !== null && 'matrix' in result).toBe(true);
    if (typeof result !== 'object' || result === null || !('matrix' in result)) throw new Error('no matrix');
    const converted = result.matrix.map((row) => row.map(toCellResult));
    expect(converted).toEqual([
      [NUM_ERROR, NUM_ERROR],
      [
        { kind: 'value', value: 7 },
        { kind: 'value', value: 8 },
      ],
    ]);
    expect(isPlainData(result)).toBe(true);
    loaded.engine.destroy();
  });

  it('gives #NUM! for a non-finite standalone scalar formula', () => {
    const loaded = load([num('A1', 1e-300)]);
    const result = loaded.engine.calculateFormula('=A1', 0);
    expect(isPlainData(result)).toBe(true);
    if (typeof result === 'object' && result !== null && 'matrix' in result) throw new Error('a matrix');
    expect(toCellResult(result)).toEqual(NUM_ERROR);
    loaded.engine.destroy();
  });
});
