import { describe, expect, it } from 'vitest';
import { loadWorkbook } from './loadWorkbook';

function loadNumber(value: number): { read: unknown; stored: unknown } {
  const loaded = loadWorkbook({
    fileName: 'x.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'S',
        visibility: 'visible',
        cells: [{ address: 'A1', kind: 'constant', value: { type: 'number', value } }],
      },
    ],
    names: [],
    externalLinks: [],
  });
  const at = { sheet: 0, row: 0, col: 0 };
  const result = { read: loaded.engine.cellValue(at), stored: loaded.engine.cellSerialized(at) };
  loaded.engine.destroy();
  return result;
}

const NUM = { errorType: 'NUM' };

// Property 5 (loadFidelity.property.test.ts) relies on these: for every finite number the adapter
// reads either the number within a relative tolerance of 1e-9 or, where the engine reads it as NaN
// or infinity, the error NUM (PR #28 review round 1, blocking 3). The stored content (cellSerialized)
// is exact everywhere. "Read" below is what the adapter returns, after that conversion.
describe('observed: how HyperFormula 3.5.0 reads back extreme number constants (through the adapter)', () => {
  it('observed: the smallest positive double reads back as the NUM error while its stored content is exact', () => {
    expect(loadNumber(5e-324)).toEqual({ read: NUM, stored: 5e-324 });
  });

  it('observed: the six extreme numbers of the review, read and stored', () => {
    const values = [1e-200, 1e-290, 1e-300, 5e-324, 1e300, 1.7976931348623157e308];
    const read: Record<string, unknown> = {};
    const stored: Record<string, unknown> = {};
    for (const value of values) {
      const result = loadNumber(value);
      read[String(value)] = result.read;
      stored[String(value)] = result.stored;
    }
    expect(read).toEqual({
      '1e-200': 1e-200,
      '1e-290': 9.999999999999999e-291,
      '1e-300': NUM,
      '5e-324': NUM,
      '1e+300': 9.999999999999999e299,
      '1.7976931348623157e+308': NUM,
    });
    expect(stored).toEqual(Object.fromEntries(values.map((v) => [String(v), v])));
  });

  it('observed: numbers beyond about 1e290 read back as the NUM error (infinity) or a rounded value and below about 1e-290 as the NUM error (NaN), with exact stored content', () => {
    const read: Record<string, unknown> = {};
    const stored: Record<string, unknown> = {};
    const values = [
      2.2250738585072014e-308, 1e-300, 1e-100, 1e-20, 1e20, 1e100, 1e300, 1.7976931348623157e308,
      -1.7976931348623157e308,
    ];
    for (const value of values) {
      const result = loadNumber(value);
      read[String(value)] = result.read;
      stored[String(value)] = result.stored;
    }
    expect(read).toEqual({
      '2.2250738585072014e-308': NUM,
      '1e-300': NUM,
      '1e-100': 1e-100,
      '1e-20': 1e-20,
      '100000000000000000000': 1e20,
      '1e+100': 1e100,
      '1e+300': 9.999999999999999e299,
      '1.7976931348623157e+308': NUM,
      '-1.7976931348623157e+308': NUM,
    });
    expect(stored).toEqual(Object.fromEntries(values.map((v) => [String(v), v])));
  });
});
