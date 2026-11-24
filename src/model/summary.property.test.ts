import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toModel } from '../import/toModel';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { sheetJsShape } from '../testing/sheetjsShape';
import { summarize } from './summary';

// Reference for Property 6. The expected summary is written from the model's own fields with a
// plain loop, and for the SheetJS-shaped run from the numbers the generator placed, not from
// the output of toModel.

function countFormulaCells(cells: readonly { kind: string }[]): number {
  let count = 0;
  for (const cell of cells) {
    if (cell.kind === 'formula') count += 1;
  }
  return count;
}

interface ArrayPlan {
  width: number;
  height: number;
  carryF: boolean;
}

interface SheetPlan {
  plainFormulas: number;
  constants: number;
  arrays: ArrayPlan[];
}

const arbArrayPlan: fc.Arbitrary<ArrayPlan> = fc.record({
  width: fc.integer({ min: 1, max: 5 }),
  height: fc.integer({ min: 1, max: 5 }),
  carryF: fc.boolean(),
});

const arbSheetPlan: fc.Arbitrary<SheetPlan> = fc.record({
  plainFormulas: fc.integer({ min: 0, max: 6 }),
  constants: fc.integer({ min: 0, max: 4 }),
  arrays: fc.array(arbArrayPlan, { maxLength: 3 }),
});

function letters(column: number): string {
  return String.fromCharCode(64 + column);
}

describe('Property 6: Summary matches the model', () => {
  // Feature: workbook-import-formula-runner, Property 6: Summary matches the model
  // One test for the one property. The first assertion generates models and checks the summary
  // against the model. The second generates SheetJS-shaped sheets with array formulas of any
  // range size and checks the count after toModel.
  it('Feature: workbook-import-formula-runner, Property 6: Summary matches the model', () => {
    let sheetsSeen = 0;
    let sheetsWithFormulas = 0;
    let hiddenSeen = 0;
    fc.assert(
      fc.property(arbWorkbookModel, (model) => {
        const summary = summarize(model);
        expect(summary.fileName).toBe(model.fileName);
        expect(summary.sheets.length).toBe(model.sheets.length);
        model.sheets.forEach((sheet, index) => {
          expect(summary.sheets[index]).toStrictEqual({
            name: sheet.name,
            visibility: sheet.visibility,
            formulaCellCount: countFormulaCells(sheet.cells),
          });
          sheetsSeen += 1;
          if (countFormulaCells(sheet.cells) > 0) sheetsWithFormulas += 1;
          if (sheet.visibility !== 'visible') hiddenSeen += 1;
        });
      }),
      { numRuns: 200 },
    );
    expect(sheetsSeen).toBeGreaterThan(0);
    expect(sheetsWithFormulas).toBeGreaterThan(0);
    expect(hiddenSeen).toBeGreaterThan(0);

    let arraySheets = 0;
    let multiCellArrays = 0;
    fc.assert(
      fc.property(fc.array(arbSheetPlan, { minLength: 1, maxLength: 3 }), (plans) => {
        const specs = plans.map((plan, sheetIndex) => {
          const cells: Record<string, Record<string, unknown>> = {};
          let row = 1;
          for (let i = 0; i < plan.plainFormulas; i += 1) {
            cells[`A${String(row)}`] = i % 2 === 0 ? { f: `B${String(row)}+1` } : { t: 'n', v: i, f: 'SUM(1,2)' };
            row += 1;
          }
          for (let i = 0; i < plan.constants; i += 1) {
            cells[`B${String(row)}`] = { t: 'n', v: i };
            row += 1;
          }
          plan.arrays.forEach((array, index) => {
            const firstColumn = 4 + index * 6;
            const lastColumn = firstColumn + array.width - 1;
            const range = `${letters(firstColumn)}1:${letters(lastColumn)}${String(array.height)}`;
            for (let r = 1; r <= array.height; r += 1) {
              for (let c = firstColumn; c <= lastColumn; c += 1) {
                const address = `${letters(c)}${String(r)}`;
                if (r === 1 && c === firstColumn) {
                  cells[address] = { t: 'n', v: 1, f: 'ROW(A1:A3)', F: range };
                } else {
                  cells[address] = array.carryF ? { t: 'n', v: 2, F: range } : { t: 'n', v: 2 };
                }
              }
            }
            if (array.width * array.height > 1) multiCellArrays += 1;
          });
          if (plan.arrays.length > 0) arraySheets += 1;
          return { name: `S${String(sheetIndex)}`, cells };
        });
        const model = toModel(sheetJsShape(specs), 'book.xlsx');
        const summary = summarize(model);
        expect(summary.sheets.map((sheet) => sheet.name)).toStrictEqual(specs.map((spec) => spec.name));
        plans.forEach((plan, index) => {
          // Formula cells outside array ranges plus one anchor per array formula.
          expect(summary.sheets[index]?.formulaCellCount).toBe(plan.plainFormulas + plan.arrays.length);
        });
      }),
      { numRuns: 200 },
    );
    expect(arraySheets).toBeGreaterThan(0);
    expect(multiCellArrays).toBeGreaterThan(0);
  });
});
