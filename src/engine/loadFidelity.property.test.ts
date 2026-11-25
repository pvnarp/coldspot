import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseCellAddress } from '../model/address';
import type { CellModel, ConstantValue, SheetModel, WorkbookModel } from '../model/workbook';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { arbExpr, evaluateExpr, renderExpr } from '../testing/referenceEvaluator';
import type { Expr } from '../testing/referenceEvaluator';
import { loadWorkbook } from './loadWorkbook';
import type { EngineBuilder, LoadedWorkbook } from './loadWorkbook';
import { buildEngineForTests } from './hyperformulaAdapter';
import type { TestEngineInstance } from './hyperformulaAdapter';

// Operand cells sit at AF31.. and formula cells at AG31.., below every generated cell (rows 1 to 30).
const FIRST_ROW = 31;
const OPERAND_COUNT = 5;

interface SheetExtras {
  operands: number[];
  exprs: Expr[];
}

// What the engine must hold for a typed error constant. Written here, not read from the source.
// null means the engine has no such error, so the constant loads as its own text.
const EXPECTED_ERROR_TYPE: Readonly<Record<string, string | null>> = {
  '#DIV/0!': 'DIV_BY_ZERO',
  '#VALUE!': 'VALUE',
  '#REF!': 'REF',
  '#NAME?': 'NAME',
  '#NUM!': 'NUM',
  '#N/A': 'NA',
  '#NULL!': null,
  '#GETTING_DATA': null,
};

type Expected = number | string | boolean | { errorType: string };

function expectedConstant(value: ConstantValue): Expected {
  if (value.type === 'error') {
    const type = EXPECTED_ERROR_TYPE[value.code];
    return type === null || type === undefined ? value.code : { errorType: type };
  }
  return value.value;
}

const arbExtras: fc.Arbitrary<SheetExtras | null> = fc.option(
  fc.record({
    operands: fc.array(fc.integer({ min: -9, max: 9 }), {
      minLength: OPERAND_COUNT,
      maxLength: OPERAND_COUNT,
    }),
    exprs: fc.array(arbExpr(3, OPERAND_COUNT), { minLength: 1, maxLength: 4 }),
  }),
  // A sheet with no operands and no formulas keeps only its generated constants, and so can be empty.
  { nil: null },
);

function operandAddress(index: number): string {
  return `AF${String(FIRST_ROW + index)}`;
}

// Keeps the generated constants, drops the generated formulas, and adds operand and arithmetic cells.
function withArithmetic(model: WorkbookModel, extras: (SheetExtras | null)[]): WorkbookModel {
  const sheets = model.sheets.map((sheet, i): SheetModel => {
    const extra = extras[i];
    const constants = sheet.cells.filter((cell) => cell.kind === 'constant');
    const added: CellModel[] = [];
    if (extra !== undefined && extra !== null) {
      extra.operands.forEach((value, index) => {
        added.push({
          address: operandAddress(index),
          kind: 'constant',
          value: { type: 'number', value },
        });
      });
      extra.exprs.forEach((expr, index) => {
        added.push({
          address: `AG${String(FIRST_ROW + index)}`,
          kind: 'formula',
          formula: renderExpr(expr, operandAddress),
        });
      });
    }
    return { ...sheet, cells: [...constants, ...added] };
  });
  return { ...model, sheets, names: [], externalLinks: [] };
}

const arbCase: fc.Arbitrary<{ model: WorkbookModel; extras: (SheetExtras | null)[] }> = arbWorkbookModel.chain(
  (model) =>
    fc.tuple(...model.sheets.map(() => arbExtras)).map((extras) => ({
      model: withArithmetic(model, extras),
      extras,
    })),
);

// Counts how often each outcome of the value rule was reached; the property asserts both are above 0.
const numberOutcomes = { readWithinTolerance: 0, readAsNumError: 0, readZero: 0 };

// Builds with the test-only adapter and keeps the instance, so a test can read the raw value.
function buildWithProbe(): { build: EngineBuilder; probe: () => TestEngineInstance } {
  let built: TestEngineInstance | undefined;
  return {
    build: (sheets, config, names) => {
      built = buildEngineForTests(sheets, config, names);
      return built;
    },
    probe: () => {
      if (built === undefined) throw new Error('no engine was built');
      return built;
    },
  };
}

function engineAt(
  loaded: LoadedWorkbook,
  sheetName: string,
  address: string,
): { sheet: number; row: number; col: number } {
  const parsed = parseCellAddress(address);
  const sheet = loaded.engine.sheetId(sheetName);
  if (!parsed.ok || sheet === undefined) throw new Error('bad address or sheet in the test');
  return { sheet, row: parsed.row - 1, col: parsed.column - 1 };
}

// Rule for a generated finite number (Property 5, task 15.4). The oracle is the engine's own raw
// read of the cell (`rawRead`, before the adapter converts it), not the adapter's result, and the
// number itself:
// - a stored 0 reads exactly 0 (the raw read is 0 too, and the adapter does not turn it into an error);
// - when the raw read is a finite number, the adapter returns that number, and it is within a
//   relative tolerance of 1e-9 of the stored number;
// - when the raw read is NaN or infinity (HyperFormula 3.5.0 does this below about 1e-290 and near
//   1.8e308, loadObservations.test.ts), the adapter returns the error NUM (blocking 3), and only then.
function expectNumberRead(actual: unknown, expected: number, rawRead: number | undefined): void {
  if (expected === 0) {
    expect(rawRead).toBe(0);
    expect(actual).toBe(0);
    numberOutcomes.readZero += 1;
    return;
  }
  expect(typeof rawRead).toBe('number');
  if (rawRead !== undefined && Number.isFinite(rawRead)) {
    expect(actual).toBe(rawRead);
    expect(Math.abs(rawRead - expected)).toBeLessThanOrEqual(1e-9 * Math.abs(expected));
    numberOutcomes.readWithinTolerance += 1;
    return;
  }
  expect(actual).toEqual({ errorType: 'NUM' });
  numberOutcomes.readAsNumError += 1;
}

function expectConstantReadBack(
  loaded: LoadedWorkbook,
  probe: TestEngineInstance,
  sheetName: string,
  cell: CellModel,
  expected: Expected,
): void {
  const at = engineAt(loaded, sheetName, cell.address);
  const actual = loaded.engine.cellValue(at);
  if (typeof expected === 'number') {
    expectNumberRead(actual, expected, probe.cellRawNumber(at));
    // The stored content is exact for every number.
    expect(loaded.engine.cellSerialized(at)).toBe(expected);
  } else {
    expect(actual).toEqual(expected);
  }
}

interface NullCase {
  codes: ('#NULL!' | '#GETTING_DATA')[];
  sheetName: string;
}

const arbNullCase: fc.Arbitrary<NullCase> = fc.record({
  codes: fc.array(fc.constantFrom<'#NULL!' | '#GETTING_DATA'>('#NULL!', '#GETTING_DATA'), {
    minLength: 1,
    maxLength: 6,
  }),
  sheetName: fc.constantFrom('Sheet1', '2020', "O'Brien"),
});

// The exception of task 15.4: a typed #NULL! or #GETTING_DATA constant reads back as text.
function checkNullErrors({ codes, sheetName }: NullCase): void {
  const cells: CellModel[] = codes.map((code, i) => ({
    address: `A${String(i + 1)}`,
    kind: 'constant',
    value: { type: 'error', code },
  }));
  const loaded = loadWorkbook({
    fileName: 'x.xlsx',
    date1904: false,
    sheets: [{ name: sheetName, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  });
  try {
    codes.forEach((code, i) => {
      const at = engineAt(loaded, sheetName, `A${String(i + 1)}`);
      const value = loaded.engine.cellValue(at);
      expect(value).toBe(code);
      expect(typeof value).toBe('string');
      // The content handed to the engine is the raw code, not text with an apostrophe.
      expect(loaded.engine.cellSerialized(at)).toBe(code);
    });
  } finally {
    loaded.engine.destroy();
  }
}

describe('PR #28 review round 2, blocking 4', () => {
  it('a stored 0 reads exactly 0, a finite raw read passes through, and only a non-finite raw read becomes NUM', () => {
    const stored = [0, 1e-290, 1e-300, 5e-324, 1, -2.5, 1e300, 1.7976931348623157e308];
    const { build, probe } = buildWithProbe();
    const cells: CellModel[] = stored.map((value, i) => ({
      address: `A${String(i + 1)}`,
      kind: 'constant',
      value: { type: 'number', value },
    }));
    const loaded = loadWorkbook(
      {
        fileName: 'x.xlsx',
        date1904: false,
        sheets: [{ name: 'S', visibility: 'visible', cells }],
        names: [],
        externalLinks: [],
      },
      build,
    );
    try {
      const rawReads = stored.map((_value, row) => probe().cellRawNumber({ sheet: 0, row, col: 0 }));
      // The oracle itself: zero and the ordinary numbers read finite, the extremes do not.
      expect(rawReads.map((raw) => raw !== undefined && Number.isFinite(raw))).toEqual([
        true,
        true,
        false,
        false,
        true,
        true,
        true,
        false,
      ]);
      stored.forEach((value, row) => {
        expectNumberRead(loaded.engine.cellValue({ sheet: 0, row, col: 0 }), value, rawReads[row]);
      });
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('load fidelity', () => {
  // Feature: workbook-import-formula-runner, Property 5: Load preserves constants and defines every sheet
  it('Property 5: Load preserves constants and defines every sheet', () => {
    const seen = {
      number: 0,
      text: 0,
      boolean: 0,
      error: 0,
      textError: 0,
      hidden: 0,
      integerLikeName: 0,
      formulaNumber: 0,
      formulaDiv0: 0,
      emptySheet: 0,
    };

    // The deterministic test above shares these counters, so the property counts from zero.
    numberOutcomes.readWithinTolerance = 0;
    numberOutcomes.readAsNumError = 0;
    numberOutcomes.readZero = 0;

    // One property: each run loads a generated workbook and a workbook of typed #NULL! and
    // #GETTING_DATA constants (the exception of task 15.4).
    fc.assert(
      fc.property(fc.record({ main: arbCase, nulls: arbNullCase }), ({ main: { model, extras }, nulls }) => {
        const { build, probe } = buildWithProbe();
        const loaded = loadWorkbook(model, build);
        try {
          // Every sheet name is defined, with its own id.
          const ids = model.sheets.map((sheet) => loaded.engine.sheetId(sheet.name));
          expect(ids.every((id) => id !== undefined)).toBe(true);
          expect(new Set(ids).size).toBe(model.sheets.length);

          model.sheets.forEach((sheet, sheetIndex) => {
            if (sheet.visibility !== 'visible') seen.hidden += 1;
            if (sheet.cells.length === 0) seen.emptySheet += 1;
            if (/^[0-9]+$/.test(sheet.name)) seen.integerLikeName += 1;
            const extra = extras[sheetIndex];
            for (const cell of sheet.cells) {
              if (cell.kind === 'constant') {
                const expected = expectedConstant(cell.value);
                expectConstantReadBack(loaded, probe(), sheet.name, cell, expected);
                if (cell.value.type === 'error') {
                  if (typeof expected === 'string') seen.textError += 1;
                  else seen.error += 1;
                } else {
                  seen[cell.value.type] += 1;
                }
                continue;
              }
              const index = Number(cell.address.slice(2)) - FIRST_ROW;
              const expr = extra?.exprs[index];
              if (extra === undefined || extra === null || expr === undefined) {
                throw new Error('formula cell with no expression');
              }
              const reference = evaluateExpr(expr, extra.operands);
              const actual = loaded.engine.cellValue(engineAt(loaded, sheet.name, cell.address));
              if (reference === 'div0') {
                seen.formulaDiv0 += 1;
                expect(actual).toEqual({ errorType: 'DIV_BY_ZERO' });
              } else {
                seen.formulaNumber += 1;
                expect(typeof actual).toBe('number');
                expect(Math.abs((actual as number) - reference)).toBeLessThanOrEqual(
                  1e-9 + 1e-9 * Math.abs(reference),
                );
              }
            }
          });
        } finally {
          loaded.engine.destroy();
        }
        checkNullErrors(nulls);
      }),
      { numRuns: 150 },
    );

    // The generator reached every case the property claims.
    for (const [name, count] of Object.entries(seen)) {
      expect({ name, reached: count > 0 }).toEqual({ name, reached: true });
    }

    expect(numberOutcomes.readWithinTolerance > 0).toBe(true);
    expect(numberOutcomes.readAsNumError > 0).toBe(true);
    expect(numberOutcomes.readZero > 0).toBe(true);
  });
});
