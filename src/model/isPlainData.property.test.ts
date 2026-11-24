import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { isPlainData } from './isPlainData';
import type { WorkbookModel } from './workbook';

// Deep equality that tells -0 from 0 (Object.is for numbers), checks array length and
// key sets, and ignores nothing. Written here so the property does not depend on how a
// test library treats -0.
function strictDeepEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Object.is(a, b);
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return a === b;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    // Compare own index keys too, so a hole in one array is not equal to an element in the other.
    const leftIndexes = Object.keys(a);
    const rightIndexes = Object.keys(b);
    if (leftIndexes.length !== rightIndexes.length) return false;
    if (!leftIndexes.every((key, i) => key === rightIndexes[i])) return false;
    return leftIndexes.every((key) => strictDeepEqual(a[Number(key)], b[Number(key)]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key, i) => key === rightKeys[i] && strictDeepEqual(left[key], right[key]));
}

// Replaces every number constant equal to 0 by -0. arbWorkbookModel never makes -0.
function withNegativeZero(model: WorkbookModel): WorkbookModel {
  return {
    ...model,
    sheets: model.sheets.map((sheet) => ({
      ...sheet,
      cells: sheet.cells.map((cell) =>
        cell.kind === 'constant' && cell.value.type === 'number' && cell.value.value === 0
          ? { ...cell, value: { type: 'number' as const, value: -0 } }
          : cell,
      ),
    })),
  };
}

const zeroModel: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: -0 } },
        { address: 'A2', kind: 'constant', value: { type: 'number', value: 0 } },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

describe('strictDeepEqual (test helper)', () => {
  it('tells -0 from 0 and finds a changed value, key or length', () => {
    expect(strictDeepEqual(0, -0)).toBe(false);
    expect(strictDeepEqual({ a: [0] }, { a: [-0] })).toBe(false);
    expect(strictDeepEqual({ a: [1] }, { a: [1] })).toBe(true);
    expect(strictDeepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(strictDeepEqual([1], [1, 2])).toBe(false);
    expect(strictDeepEqual({ a: 1 }, { b: 1 })).toBe(false);
  });
  it('tells a hole from an element, in either direction', () => {
    // eslint-disable-next-line no-sparse-arrays
    const holey = [, 2] as unknown[];
    expect(strictDeepEqual(holey, [undefined, 2])).toBe(false);
    expect(strictDeepEqual([undefined, 2], holey)).toBe(false);
    expect(strictDeepEqual(holey, [1, 2])).toBe(false);
    expect(strictDeepEqual(holey, holey)).toBe(true);
  });
});

describe('workbook model and negative zero', () => {
  // The model type allows -0 (a number constant), for example from an imported cell
  // that holds -0. isPlainData accepts it because -0 is a finite number, and
  // structuredClone keeps it, so the clone still equals the model under Object.is.
  it('accepts -0 and keeps it through structuredClone', () => {
    expect(isPlainData(zeroModel)).toBe(true);
    const copy = structuredClone(zeroModel);
    expect(strictDeepEqual(copy, zeroModel)).toBe(true);
    const first = copy.sheets[0]?.cells[0];
    expect(first?.kind === 'constant' && first.value.type === 'number' && Object.is(first.value.value, -0)).toBe(
      true,
    );
  });
});

describe('Property 1: Workbook model is plain data and survives transfer', () => {
  // Feature: workbook-import-formula-runner, Property 1: Workbook model is plain data and survives transfer
  // One test for the one property. It makes two runs: the generated models as they are, and the
  // same models with every zero number constant made -0 (arbWorkbookModel never makes -0).
  it('Feature: workbook-import-formula-runner, Property 1: Workbook model is plain data and survives transfer', () => {
    fc.assert(
      fc.property(arbWorkbookModel, (model) => {
        expect(isPlainData(model)).toBe(true);
        const copy = structuredClone(model);
        expect(copy).not.toBe(model);
        expect(strictDeepEqual(copy, model)).toBe(true);
      }),
      { numRuns: 200 },
    );
    fc.assert(
      fc.property(arbWorkbookModel, (generated) => {
        const model = withNegativeZero(generated);
        expect(isPlainData(model)).toBe(true);
        expect(strictDeepEqual(structuredClone(model), model)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
