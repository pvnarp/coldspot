import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ErrorLiteral, SheetVisibility } from '../model/workbook';
import { sheetJsShape } from '../testing/sheetjsShape';
import { toModel } from './toModel';

// Reference for Property 2. It is built from the generated specification, not from toModel's
// decision order: expected cells come straight from what the generator placed, and an array
// range is known by construction.

const ERROR_TEXTS: readonly ErrorLiteral[] = [
  '#NULL!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#N/A',
  '#GETTING_DATA',
];

const SHEET_NAMES: readonly string[] = ['Sheet1', 'SHEET1', 'My Sheet', "O'Brien", '123', 'a b', 'Data (2)'];

const FORMULA_PIECES: readonly string[] = [
  'A1',
  '+',
  '*2',
  '"a""b"',
  '"x, y"',
  "'My Sheet'!B2",
  "'O''Brien'!C3",
  '_xlfn.XLOOKUP(',
  '_xlfn._xlws.SORT(',
  'SUM(A1,)',
  'IF(A1,,B1)',
  ',',
  ' ',
  '\n',
  'Rate',
  '{1,2;3,4}',
  ')',
];

type CellSpec =
  | { k: 'num'; v: number }
  | { k: 'text'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'err'; code: ErrorLiteral }
  | { k: 'formula'; f: string; cached: number | undefined }
  | { k: 'styledEmpty' };

interface ArraySpec {
  f: string;
  anchorCached: number;
  width: 1 | 2;
  row: number;
  height: number;
  cachedValues: (number | string | boolean)[];
  rangeCellsCarryF: boolean;
}

interface SheetSpec {
  name: string;
  hidden: 0 | 1 | 2;
  plain: (CellSpec | undefined)[];
  arrays: ArraySpec[];
}

const GRID_COLUMNS = 4;
const GRID_CELLS = 20;

const arbFormulaText: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...FORMULA_PIECES), { minLength: 1, maxLength: 8 })
  .map((pieces) => pieces.join(''));

const arbText: fc.Arbitrary<string> = fc.oneof(
  fc.string({ minLength: 1, maxLength: 12 }),
  fc.constantFrom('=SUM(A1)', '"quoted"', "it's", 'line\nbreak', '  ', '#N/A', 'TRUE', ''),
);

const arbFiniteNumber: fc.Arbitrary<number> = fc.double({ noNaN: true, noDefaultInfinity: true });

const arbCellSpec: fc.Arbitrary<CellSpec> = fc.oneof(
  arbFiniteNumber.map((v): CellSpec => ({ k: 'num', v })),
  arbText.map((v): CellSpec => ({ k: 'text', v })),
  fc.boolean().map((v): CellSpec => ({ k: 'bool', v })),
  fc.constantFrom(...ERROR_TEXTS).map((code): CellSpec => ({ k: 'err', code })),
  fc
    .record({ f: arbFormulaText, cached: fc.option(arbFiniteNumber, { nil: undefined }) })
    .map(({ f, cached }): CellSpec => ({ k: 'formula', f, cached })),
  fc.constant<CellSpec>({ k: 'styledEmpty' }),
);

const arbArraySpec: fc.Arbitrary<ArraySpec> = fc.record({
  f: arbFormulaText,
  anchorCached: arbFiniteNumber,
  width: fc.constantFrom<1 | 2>(1, 2),
  row: fc.integer({ min: 1, max: 4 }),
  height: fc.integer({ min: 0, max: 2 }),
  cachedValues: fc.array(fc.oneof(arbFiniteNumber, arbText, fc.boolean()), { minLength: 6, maxLength: 6 }),
  rangeCellsCarryF: fc.boolean(),
});

const arbSheets: fc.Arbitrary<SheetSpec[]> = fc
  .uniqueArray(fc.constantFrom(...SHEET_NAMES), { minLength: 1, maxLength: 4 })
  .chain((names) =>
    fc.tuple(
      ...names.map((name) =>
        fc.record({
          name: fc.constant(name),
          hidden: fc.constantFrom<0 | 1 | 2>(0, 1, 2),
          plain: fc.array(fc.option(arbCellSpec, { nil: undefined }), { minLength: GRID_CELLS, maxLength: GRID_CELLS }),
          arrays: fc.array(arbArraySpec, { maxLength: 2 }),
        }),
      ),
    ),
  );

function columnLetters(column: number): string {
  return String.fromCharCode(64 + column);
}

function addressOf(column: number, row: number): string {
  return `${columnLetters(column)}${String(row)}`;
}

function rawCell(spec: CellSpec): Record<string, unknown> | undefined {
  switch (spec.k) {
    case 'num':
      return { t: 'n', v: spec.v };
    case 'text':
      return { t: 's', v: spec.v };
    case 'bool':
      return { t: 'b', v: spec.v };
    case 'err':
      return { t: 'e', v: 0, w: spec.code };
    case 'formula':
      return spec.cached === undefined ? { f: spec.f } : { t: 'n', v: spec.cached, f: spec.f };
    case 'styledEmpty':
      return { t: 'z' };
  }
}

function expectedConstant(spec: CellSpec): unknown {
  switch (spec.k) {
    case 'num':
      return { type: 'number', value: spec.v };
    case 'text':
      return { type: 'text', value: spec.v };
    case 'bool':
      return { type: 'boolean', value: spec.v };
    case 'err':
      return { type: 'error', code: spec.code };
    default:
      return undefined;
  }
}

interface Tally {
  anchors: number;
  rangeCellsDropped: number;
  rangeCellsWithF: number;
  formulas: number;
  constantsOf: Set<string>;
  hiddenSheets: number;
  veryHiddenSheets: number;
  styledEmpty: number;
  formulasWithCached: number;
}

function newTally(): Tally {
  return {
    anchors: 0,
    rangeCellsDropped: 0,
    rangeCellsWithF: 0,
    formulas: 0,
    constantsOf: new Set<string>(),
    hiddenSheets: 0,
    veryHiddenSheets: 0,
    styledEmpty: 0,
    formulasWithCached: 0,
  };
}

function visibilityOf(hidden: 0 | 1 | 2): SheetVisibility {
  return hidden === 0 ? 'visible' : hidden === 1 ? 'hidden' : 'veryHidden';
}

function checkSheets(sheets: SheetSpec[], tally: Tally): void {
  const raw: Record<string, Record<string, Record<string, unknown>>> = {};
  const expected: { name: string; visibility: SheetVisibility; cells: unknown[] }[] = [];

  for (const sheet of sheets) {
    const cells: Record<string, Record<string, unknown>> = {};
    const placed: { row: number; column: number; cell: unknown }[] = [];

    sheet.arrays.forEach((array, index) => {
      const column1 = 6 + 2 * index;
      const column2 = column1 + array.width - 1;
      const row2 = array.row + array.height;
      const range = `${addressOf(column1, array.row)}:${addressOf(column2, row2)}`;
      let next = 0;
      for (let row = array.row; row <= row2; row += 1) {
        for (let column = column1; column <= column2; column += 1) {
          const address = addressOf(column, row);
          if (row === array.row && column === column1) {
            cells[address] = { t: 'n', v: array.anchorCached, f: array.f, F: range };
            placed.push({
              row,
              column,
              cell: { address, kind: 'formula', formula: array.f, arrayRange: range },
            });
            tally.anchors += 1;
          } else {
            const cached = array.cachedValues[next % array.cachedValues.length] ?? 0;
            next += 1;
            const base: Record<string, unknown> =
              typeof cached === 'number'
                ? { t: 'n', v: cached }
                : typeof cached === 'string'
                  ? { t: 's', v: cached }
                  : { t: 'b', v: cached };
            cells[address] = array.rangeCellsCarryF ? { ...base, F: range } : base;
            tally.rangeCellsDropped += 1;
            if (array.rangeCellsCarryF) tally.rangeCellsWithF += 1;
          }
        }
      }
    });

    sheet.plain.forEach((spec, index) => {
      if (spec === undefined) return;
      const column = (index % GRID_COLUMNS) + 1;
      const row = Math.floor(index / GRID_COLUMNS) + 1;
      const address = addressOf(column, row);
      const cell = rawCell(spec);
      if (cell === undefined) return;
      cells[address] = cell;
      if (spec.k === 'formula') {
        placed.push({ row, column, cell: { address, kind: 'formula', formula: spec.f } });
        tally.formulas += 1;
        if (spec.cached !== undefined) tally.formulasWithCached += 1;
      } else if (spec.k === 'styledEmpty') {
        tally.styledEmpty += 1;
      } else {
        placed.push({ row, column, cell: { address, kind: 'constant', value: expectedConstant(spec) } });
        tally.constantsOf.add(spec.k);
      }
    });

    if (sheet.hidden === 1) tally.hiddenSheets += 1;
    if (sheet.hidden === 2) tally.veryHiddenSheets += 1;
    raw[sheet.name] = cells;
    placed.sort((a, b) => a.row - b.row || a.column - b.column);
    expected.push({ name: sheet.name, visibility: visibilityOf(sheet.hidden), cells: placed.map((p) => p.cell) });
  }

  const empty: Record<string, Record<string, unknown>> = {};
  const workbook = sheetJsShape(
    sheets.map((sheet) => ({ name: sheet.name, hidden: sheet.hidden, cells: raw[sheet.name] ?? empty })),
  );
  const model = toModel(workbook, 'book.xlsx');
  expect(model.sheets).toStrictEqual(expected);
}

describe('Property 2: Import preserves cells and formula text', () => {
  // Feature: workbook-import-formula-runner, Property 2: Import preserves cells and formula text
  // One test for the one property, with two runs. The first generates whole workbooks (constants of
  // every type, formulas, array anchors with range cells, styled empty cells, hidden sheets). The
  // second generates formulas alone, as arbitrary text, and checks the text is unchanged.
  it('Feature: workbook-import-formula-runner, Property 2: Import preserves cells and formula text', () => {
    const tally = newTally();
    fc.assert(
      fc.property(arbSheets, (sheets) => {
        checkSheets(sheets, tally);
      }),
      { numRuns: 300 },
    );
    // The generator reached every case the property names.
    expect(tally.anchors).toBeGreaterThan(0);
    expect(tally.rangeCellsDropped).toBeGreaterThan(0);
    expect(tally.rangeCellsWithF).toBeGreaterThan(0);
    expect(tally.formulas).toBeGreaterThan(0);
    expect(tally.formulasWithCached).toBeGreaterThan(0);
    expect(tally.styledEmpty).toBeGreaterThan(0);
    expect(tally.hiddenSheets).toBeGreaterThan(0);
    expect(tally.veryHiddenSheets).toBeGreaterThan(0);
    expect([...tally.constantsOf].sort()).toStrictEqual(['bool', 'err', 'num', 'text']);

    fc.assert(
      fc.property(fc.array(fc.string({ minLength: 1, maxLength: 30 }), { minLength: 1, maxLength: 10 }), (texts) => {
        const cells: Record<string, Record<string, unknown>> = {};
        texts.forEach((text, index) => {
          cells[addressOf(1, index + 1)] = { f: text };
        });
        const model = toModel(sheetJsShape([{ name: 'S', cells }]), 'book.xlsx');
        expect(model.sheets[0]?.cells).toStrictEqual(
          texts.map((text, index) => ({ address: addressOf(1, index + 1), kind: 'formula', formula: text })),
        );
      }),
      { numRuns: 200 },
    );
  });
});
