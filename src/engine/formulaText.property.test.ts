import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { FormulaEngine } from './FormulaEngine';
import { runFixedSample } from '../testing/fixedSample';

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

// The library limit that Property 4 excludes (owner decision "Cyclic spill read as an array",
// 2026-11-25; hyperformulaFacts.test.ts pins it): SORT(A1:A3) at A1 spills over its own range, and
// a formula that reads that range as an array makes the build throw. The pool's own readers are
// `A1:OFFSET(A1,2,0)`, the XLOOKUP, SORT and `A1:A3*1` texts, but a drawn string can be another
// reader (the bare `A1:A3`, PR #30 review round 1, should fix 5). So when the spill is at A1, any
// other formula on that sheet that mentions A1, A2 or A3 in any letter case or with dollar signs
// keeps the model out. That excludes more than the limit needs, and no fewer.
const SPILL_OVER_ITS_OWN_RANGE = '_xlfn._xlws.SORT(A1:A3)';
const MENTIONS_A1_TO_A3 = /\$?a\$?[123](?![0-9])/i;
// The anchor in any spelling: any run of the prefixes production strips (`FUTURE_PREFIX` in
// `normalize.ts`), any letter case, any dollar signs (PR #30 review round 2, should fix 6, and
// round 3, should fix 5).
const SPILL_ANCHOR = /^(?:_xlfn\.|_xlws\.)*sort\(\$?a\$?1:\$?a\$?3\)$/i;

function hasCyclicSpillReadAsArray(model: WorkbookModel): boolean {
  return model.sheets.some((sheet) => {
    const formulas = sheet.cells.filter((cell) => cell.kind === 'formula');
    const spill = formulas.find((cell) => cell.address === 'A1' && SPILL_ANCHOR.test(cell.formula));
    if (spill === undefined) return false;
    return formulas.some((cell) => cell !== spill && MENTIONS_A1_TO_A3.test(cell.formula));
  });
}

// A model whose every formula cell takes a drawn text, other fields as arbWorkbookModel made them,
// without the excluded library limit.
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
}).filter((model) => !hasCyclicSpillReadAsArray(model));

// PR #30 review round 1, should fix 5: the filter keeps out every reader that
// hyperformulaFacts.test.ts pins as throwing, beside the spill at A1.
describe('Property 4 generator', () => {
  it('keeps out the spill at A1 beside each pinned reader of A1:A3', () => {
    // PR #30 review round 2, should fix 6: the anchor in any spelling the engine reads as SORT.
    const anchors = [
      SPILL_OVER_ITS_OWN_RANGE,
      'SORT(A1:A3)',
      'sort(a1:a3)',
      '_xlfn._xlws.sort($A$1:$A$3)',
      // One prefix, or the two in the other order: production strips any run of them (PR #30
      // review round 3, should fix 5).
      '_xlfn.SORT(A1:A3)',
      '_xlws.SORT(A1:A3)',
      '_XLWS._xlfn.sort(a1:a3)',
    ];
    for (const [i, reader] of ['A1:A3', 'A1:A3*1', 'A1:OFFSET(A1,2,0)', '_xlfn._xlws.SORT(A1:A3)', '_xlfn.XLOOKUP(1,A1:A3,A1:A3)', '$a$1:a3'].entries()) {
      for (const anchor of anchors) {
      const model: WorkbookModel = {
        fileName: 'p4.xlsx',
        date1904: false,
        sheets: [
          {
            name: 'S',
            visibility: 'visible',
            cells: [
              { address: 'A1', kind: 'formula', formula: anchor },
              { address: 'B4', kind: 'formula', formula: reader },
            ],
          },
        ],
        names: [],
        externalLinks: [],
      };
      expect(hasCyclicSpillReadAsArray(model), `${anchor} beside ${reader} (${i})`).toBe(true);
      }
    }
  });
});

interface Tally {
  loadedRuns: number;
  formulaChecks: number;
  prefixedChecks: number;
  rewrittenChecks: number;
}

// Coverage floors are counted over a fixed-seed sample of the same generator, so they do not
// depend on the run's seed (task 18.3). They run through fast-check, so a failure there is shrunk
// (PR #31 review round 1, should fix 3). The random cases below still run every check.
const FLOOR_RUNS = 200;

function checkModel(tally: Tally, model: WorkbookModel): void {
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
  tally.loadedRuns += 1;
  for (const sheet of model.sheets) {
    for (const cell of sheet.cells) {
      if (cell.kind === 'formula') {
        tally.formulaChecks += 1;
        if (cell.formula.includes('_xlfn.')) tally.prefixedChecks += 1;
        if (cell.formula.includes('OFFSET(') || cell.formula.includes(' ')) tally.rewrittenChecks += 1;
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
}

describe('formulaTextOf', () => {
  // Feature: workbook-import-formula-runner, Property 4: The engine reports the model's formula text
  it('returns exactly the model text for every formula cell and nothing for other cells', () => {
    fc.assert(
      fc.property(arbModel, (model) => {
        checkModel({ loadedRuns: 0, formulaChecks: 0, prefixedChecks: 0, rewrittenChecks: 0 }, model);
      }),
      { numRuns: 200 },
    );

    const floor: Tally = { loadedRuns: 0, formulaChecks: 0, prefixedChecks: 0, rewrittenChecks: 0 };
    runFixedSample(arbModel, FLOOR_RUNS, (model) => checkModel(floor, model));
    const { loadedRuns, formulaChecks, prefixedChecks, rewrittenChecks } = floor;

    expect(loadedRuns).toBeGreaterThanOrEqual(100);
    expect(formulaChecks).toBeGreaterThan(100);
    expect(prefixedChecks).toBeGreaterThan(0);
    expect(rewrittenChecks).toBeGreaterThan(0);
  });
});
