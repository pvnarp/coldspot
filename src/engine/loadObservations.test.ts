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

// Property 5 (loadFidelity.property.test.ts) relies on these: it checks cellValue only inside the
// band 1e-100 to 1e100 and checks the stored content (cellSerialized) exactly everywhere.
describe('observed: how HyperFormula 3.5.0 reads back extreme number constants (through the adapter)', () => {
  it('observed: the smallest positive double reads back as NaN while its stored content is exact', () => {
    expect(loadNumber(5e-324)).toEqual({ read: Number.NaN, stored: 5e-324 });
  });

  it('observed: numbers beyond about 1e290 read back as infinity or a rounded value and below about 1e-290 as NaN, with exact stored content', () => {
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
      '2.2250738585072014e-308': Number.NaN,
      '1e-300': Number.NaN,
      '1e-100': 1e-100,
      '1e-20': 1e-20,
      '100000000000000000000': 1e20,
      '1e+100': 1e100,
      '1e+300': 9.999999999999999e299,
      '1.7976931348623157e+308': Infinity,
      '-1.7976931348623157e+308': -Infinity,
    });
    expect(stored).toEqual(Object.fromEntries(values.map((v) => [String(v), v])));
  });
});
