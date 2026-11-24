import { describe, expect, it } from 'vitest';
import { buildEngineConfig } from './config';
import { buildEngineForTests } from './hyperformulaAdapter';
import type { EngineContent, TestEngineInstance } from './hyperformulaAdapter';

// Characterization tests for HyperFormula 3.5.0, read through the adapter (the only src/ file that
// imports the library). They record what the engine does, so that an engine upgrade that changes
// it fails here and sends us back to the design. The engine is built with `buildEngineConfig`
// (licenseKey 'gpl-v3', the design's limits and address mapping, library defaults otherwise).

function build(rows: EngineContent[][]): TestEngineInstance {
  return buildEngineForTests({ Sheet1: rows }, buildEngineConfig(false), []);
}

const HIGH_PRECISION_SUM = 0.1 + 0.2;
const HIGH_PRECISION = 1.2345678901234567;

function at(col: number): { sheet: number; row: number; col: number } {
  return { sheet: 0, row: 0, col };
}

describe('PR #19 review round 3, blocking 2', () => {
  // Constants as task 15.3 loads them: numbers as they are, an error constant as its code,
  // text as an apostrophe followed by the text.
  const loaded: EngineContent[] = [HIGH_PRECISION_SUM, HIGH_PRECISION, '#N/A', "'#N/A"];

  function buildAndRestore(): TestEngineInstance {
    const engine = build([[...loaded]]);
    engine.setCells(loaded.map((_content, col) => ({ address: at(col), content: 5 })));
    engine.setCells(loaded.map((content, col) => ({ address: at(col), content })));
    return engine;
  }

  it('getCellValue rounds a high-precision number, so it does not equal the imported number', () => {
    const engine = buildAndRestore();
    // Old expectation (spec assumption): toBe(0.30000000000000004) and toBe(1.2345678901234567).
    expect(engine.cellValue(at(0))).toBe(0.3);
    expect(engine.cellValue(at(1))).toBe(1.2345678901);
  });

  it('getCellValue returns an error object for a typed #N/A, not the code string', () => {
    const engine = buildAndRestore();
    // Old expectation (spec assumption): toBe('#N/A').
    expect(engine.cellValue(at(2))).toEqual({ errorType: 'NA' });
    const detail = engine.cellError(at(2));
    expect(detail?.type).toBe('NA');
    expect(detail?.value).toBe('#N/A');
  });

  it('getCellValue returns the string #N/A for the text "#N/A" (unchanged from the spec assumption)', () => {
    const engine = buildAndRestore();
    expect(engine.cellValue(at(3))).toBe('#N/A');
    expect(engine.cellError(at(3))).toBeUndefined();
  });

  it('getCellSerialized equals the exact content used to load each constant', () => {
    const engine = buildAndRestore();
    loaded.forEach((content, col) => {
      expect(engine.cellSerialized(at(col))).toBe(content);
    });
  });

  it('getCellSerialized separates a typed #N/A from the text "#N/A"', () => {
    const engine = buildAndRestore();
    expect(engine.cellSerialized(at(2))).not.toBe(engine.cellSerialized(at(3)));
  });

  it('getCellSerialized returns the load content for booleans, apostrophe text, empty text and an empty cell', () => {
    const contents: EngineContent[] = [true, false, "'abc", "'123", "'", "'=1+1", null];
    const engine = build([contents]);
    contents.forEach((content, col) => {
      expect(engine.cellSerialized(at(col))).toBe(content);
    });
  });
});

describe('PR #19 review round 3, blocking 3', () => {
  it('a #NULL! constant loaded as its code string is text, so B1 = A1 is text and not an error of type NULL', () => {
    const engine = build([['#NULL!', '=A1']]);
    // Old expectation (spec assumption): B1 is a DetailedCellError whose type is 'NULL'.
    expect(engine.cellValue(at(0))).toBe('#NULL!');
    expect(engine.cellValueType(at(0))).toBe('STRING');
    expect(engine.cellValue(at(1))).toBe('#NULL!');
    expect(engine.cellValueType(at(1))).toBe('STRING');
    expect(engine.cellSerialized(at(0))).toBe('#NULL!');
  });

  it('the error literal =#NULL! is a parse error in the engine, so it cannot be used to load a #NULL! constant', () => {
    const engine = build([['=#NULL!']]);
    expect(engine.cellValue(at(0))).toEqual({ errorType: 'ERROR' });
    const detail = engine.cellError(at(0));
    expect(detail?.type).toBe('ERROR');
    expect(detail?.message).toBe('Parsing error. Unknown error literal');
  });

  it('a formula over a #NULL! constant sees text: ISERROR is false and ISTEXT is true', () => {
    const engine = build([['#NULL!', '=ISERROR(A1)', '=ISTEXT(A1)']]);
    expect(engine.cellValue(at(1))).toBe(false);
    expect(engine.cellValue(at(2))).toBe(true);
  });
});

describe('PR #28 review round 1, blocking 6', () => {
  it('pinned: TRUE and FALSE passed at build time as boolean values evaluate as booleans, and are not formulas', () => {
    const engine = buildEngineForTests({ Sheet1: [['=TRUE', '=NOT(FALSE)', '=IF(false,1,2)']] }, buildEngineConfig(false), [
      { name: 'TRUE', expression: true },
      { name: 'FALSE', expression: false },
    ]);
    expect([0, 1, 2].map((col) => engine.cellValue(at(col)))).toEqual([true, true, 2]);
    expect(engine.namedExpressionFormula('TRUE')).toBeUndefined();
    expect(engine.namedExpressionFormula('FALSE')).toBeUndefined();
  });
});
