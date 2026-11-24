import { describe, expect, it } from 'vitest';
import { isPlainData } from './isPlainData';
import type { WorkbookModel } from './workbook';

const model: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 1.5 } },
        { address: 'A2', kind: 'constant', value: { type: 'text', value: 'x' } },
        { address: 'A3', kind: 'constant', value: { type: 'boolean', value: true } },
        { address: 'A4', kind: 'constant', value: { type: 'error', code: '#N/A' } },
        { address: 'B1', kind: 'formula', formula: 'SUM(A1:A2)', arrayRange: 'B1:B2' },
      ],
    },
  ],
  names: [{ name: 'Rate', scope: null, reference: '7' }],
  externalLinks: [{ index: 1, file: null }],
};

describe('isPlainData', () => {
  it('accepts the workbook model shape', () => {
    expect(isPlainData(model)).toBe(true);
  });

  it('accepts each plain kind', () => {
    for (const value of ['', 'a', 0, -1.5, true, false, null, [], {}, [1, 'a', null], { a: { b: [] } }]) {
      expect(isPlainData(value)).toBe(true);
    }
  });

  it('accepts an object with a null prototype', () => {
    expect(isPlainData(Object.assign(Object.create(null) as object, { a: 1 }))).toBe(true);
  });

  it('rejects undefined, also as a key value or array item', () => {
    expect(isPlainData(undefined)).toBe(false);
    expect(isPlainData({ a: undefined })).toBe(false);
    expect(isPlainData([undefined])).toBe(false);
    expect(isPlainData({ ...model, names: [{ name: 'a', scope: undefined, reference: '1' }] })).toBe(false);
  });

  it('rejects class instances', () => {
    class Cell {
      address = 'A1';
    }
    expect(isPlainData(new Cell())).toBe(false);
    expect(isPlainData({ cells: [new Cell()] })).toBe(false);
  });

  it('rejects Map, Set, Date and RegExp', () => {
    expect(isPlainData(new Map())).toBe(false);
    expect(isPlainData(new Set())).toBe(false);
    expect(isPlainData(new Date(0))).toBe(false);
    expect(isPlainData(/a/)).toBe(false);
    expect(isPlainData({ a: new Map() })).toBe(false);
  });

  it('rejects functions, symbols and bigint', () => {
    expect(isPlainData(() => 1)).toBe(false);
    expect(isPlainData({ f: () => 1 })).toBe(false);
    expect(isPlainData(Symbol('s'))).toBe(false);
    expect(isPlainData(BigInt(1))).toBe(false);
  });

  it('rejects NaN and infinities', () => {
    expect(isPlainData(NaN)).toBe(false);
    expect(isPlainData(Infinity)).toBe(false);
    expect(isPlainData(-Infinity)).toBe(false);
    expect(isPlainData({ value: NaN })).toBe(false);
    expect(isPlainData([Infinity])).toBe(false);
  });

  it('rejects sparse arrays, symbol keys and cycles', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(isPlainData([1, , 3])).toBe(false);
    expect(isPlainData({ [Symbol('k')]: 1 })).toBe(false);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(isPlainData(cyclic)).toBe(false);
  });

  it('accepts a shared (non-cyclic) reference used twice', () => {
    const shared = { a: 1 };
    expect(isPlainData({ x: shared, y: shared })).toBe(true);
  });

  describe('property descriptors', () => {
    it('rejects an enumerable getter without calling it', () => {
      let calls = 0;
      const value = {};
      Object.defineProperty(value, 'a', {
        enumerable: true,
        get: () => {
          calls += 1;
          return 1;
        },
      });
      expect(isPlainData(value)).toBe(false);
      expect(calls).toBe(0);
    });

    it('rejects a throwing getter and does not throw', () => {
      const value = {};
      Object.defineProperty(value, 'a', {
        enumerable: true,
        get: () => {
          throw new Error('boom');
        },
      });
      expect(isPlainData(value)).toBe(false);
    });

    it('rejects a non-enumerable getter', () => {
      const value = {};
      Object.defineProperty(value, 'a', { enumerable: false, get: () => 1 });
      expect(isPlainData(value)).toBe(false);
    });

    it('rejects a non-enumerable own field whose value is undefined', () => {
      const value = { a: 1 };
      Object.defineProperty(value, 'hidden', { enumerable: false, value: undefined });
      expect(isPlainData(value)).toBe(false);
    });

    it('rejects a non-enumerable own field with a plain value', () => {
      const value = { a: 1 };
      Object.defineProperty(value, 'hidden', { enumerable: false, value: 2 });
      expect(isPlainData(value)).toBe(false);
    });

    it('rejects a getter and a hidden field inside an array item or as an array property', () => {
      const item = {};
      Object.defineProperty(item, 'a', { enumerable: true, get: () => 1 });
      expect(isPlainData([item])).toBe(false);
      const list: unknown[] = [1];
      Object.defineProperty(list, 'extra', { enumerable: false, value: 1 });
      expect(isPlainData(list)).toBe(false);
      const getterList: unknown[] = [];
      Object.defineProperty(getterList, '0', { enumerable: true, get: () => 1 });
      expect(isPlainData(getterList)).toBe(false);
    });

    it('still accepts a plain array and a plain object with data properties', () => {
      expect(isPlainData([1, [2], { a: 'x' }])).toBe(true);
    });
  });
});

describe('isPlainData and proxies', () => {
  it('rejects a transparent Proxy of a plain object, at the top and nested', () => {
    expect(isPlainData(new Proxy({ a: 1 }, {}))).toBe(false);
    expect(isPlainData({ inner: new Proxy({ a: 1 }, {}) })).toBe(false);
    expect(isPlainData([new Proxy([1], {})])).toBe(false);
  });
});
