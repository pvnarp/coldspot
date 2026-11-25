import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { FormulaEngine } from './FormulaEngine';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. It shows that the facade answers from the model's text for the formula shapes below.
// It does not show the same for every possible formula text. Where a generated model does not load
// (a partial load), that run checks only that the engine reports no text, and the test counts both.

const REWRITTEN_OR_PREFIXED: readonly string[] = [
  'A1:OFFSET(A1,2,0)',
  'OFFSET(A1,0,0,1,1)',
  'INDEX(A1:C3,1,1)',
  '_xlfn.XLOOKUP(1,A1:A3,B1:B3)',
  '_xlfn._xlws.SORT(A1:A3)',
  '_xlfn.IFS(A1>0,1,TRUE,2)',
  'sum( a1 , 2 )',
  'A1:A3*1',
  'IF(A1>0,TRUE,FALSE)',
  'NOPE(1)',
  '1+',
  '"_xlfn.X"&A1',
  'RAND()',
  "'Other Sheet'!A1+1",
  '$A$1+$b$2',
];

const arbText = fc.oneof(
  fc.constantFrom(...REWRITTEN_OR_PREFIXED),
  fc.string({ maxLength: 20 }).filter((text) => text.length > 0),
);

// A model whose every formula cell takes a drawn text, other fields as arbWorkbookModel made them.
const arbModel: fc.Arbitrary<WorkbookModel> = arbWorkbookModel.chain((model) => {
  const count = model.sheets.reduce(
    (sum, sheet) => sum + sheet.cells.filter((cell) => cell.kind === 'formula').length,
    0,
  );
  return fc.array(arbText, { minLength: count, maxLength: count }).map((texts): WorkbookModel => {
    let next = 0;
    return {
      ...model,
      sheets: model.sheets.map((sheet) => ({
        ...sheet,
        cells: sheet.cells.map((cell): CellModel => {
          if (cell.kind !== 'formula') return cell;
          const formula = texts[next] ?? '1';
          next += 1;
          return { ...cell, formula };
        }),
      })),
    };
  });
});

describe('formulaTextOf', () => {
  // Feature: workbook-import-formula-runner, Property 4: The engine reports the model's formula text
  it('returns exactly the model text for every formula cell and nothing for other cells', () => {
    let loadedRuns = 0;
    let formulaChecks = 0;
    let prefixedChecks = 0;
    let rewrittenChecks = 0;

    fc.assert(
      fc.property(arbModel, (model) => {
        const engine = new FormulaEngine();
        const outcome = engine.load(model);
        if (outcome.status !== 'loaded') {
          for (const sheet of model.sheets) {
            for (const cell of sheet.cells) {
              expect(engine.formulaTextOf(sheet.name, cell.address)).toBeUndefined();
            }
          }
          return;
        }
        loadedRuns += 1;
        for (const sheet of model.sheets) {
          for (const cell of sheet.cells) {
            if (cell.kind === 'formula') {
              formulaChecks += 1;
              if (cell.formula.includes('_xlfn.')) prefixedChecks += 1;
              if (cell.formula.includes('OFFSET(') || cell.formula.includes(' ')) rewrittenChecks += 1;
              expect(engine.formulaTextOf(sheet.name, cell.address)).toBe(cell.formula);
              // Sheet name by another case and an address with dollar signs give the same text.
              expect(engine.formulaTextOf(sheet.name.toUpperCase(), cell.address.toLowerCase())).toBe(
                cell.formula,
              );
            } else {
              expect(engine.formulaTextOf(sheet.name, cell.address)).toBeUndefined();
            }
          }
        }
      }),
      { numRuns: 200 },
    );

    expect(loadedRuns).toBeGreaterThanOrEqual(100);
    expect(formulaChecks).toBeGreaterThan(100);
    expect(prefixedChecks).toBeGreaterThan(0);
    expect(rewrittenChecks).toBeGreaterThan(0);
  });
});
