/* eslint-disable no-restricted-imports -- This file records facts about the library itself, so it imports it directly; the adapter does not exist yet. */
import { DetailedCellError, HyperFormula } from 'hyperformula';
import type { RawCellContent } from 'hyperformula';
/* eslint-enable no-restricted-imports */
import { describe, expect, it } from 'vitest';

// Characterization tests for HyperFormula 3.5.0 with the configuration the design specifies
// (licenseKey 'gpl-v3', engine defaults otherwise). They record what the engine does, so that
// an engine upgrade that changes it fails here and sends us back to the design.

const config = { licenseKey: 'gpl-v3' } as const;

const HIGH_PRECISION_SUM = 0.1 + 0.2;
const HIGH_PRECISION = 1.2345678901234567;

describe('PR #19 review round 3, blocking 2', () => {
  // Constants as task 15.3 loads them: numbers as they are, an error constant as its code,
  // text as an apostrophe followed by the text.
  const loaded: RawCellContent[] = [HIGH_PRECISION_SUM, HIGH_PRECISION, '#N/A', "'#N/A"];

  function buildAndRestore(): HyperFormula {
    const hf = HyperFormula.buildFromSheets({ Sheet1: [[...loaded]] }, config);
    const sheet = hf.getSheetId('Sheet1');
    if (sheet === undefined) throw new Error('Sheet1 missing');
    hf.batch(() => {
      loaded.forEach((_content, col) => {
        hf.setCellContents({ sheet, row: 0, col }, 5);
      });
    });
    hf.batch(() => {
      loaded.forEach((content, col) => {
        hf.setCellContents({ sheet, row: 0, col }, content);
      });
    });
    return hf;
  }

  it('getCellValue rounds a high-precision number, so it does not equal the imported number', () => {
    const hf = buildAndRestore();
    // Old expectation (spec assumption): toBe(0.30000000000000004) and toBe(1.2345678901234567).
    expect(hf.getCellValue({ sheet: 0, row: 0, col: 0 })).toBe(0.3);
    expect(hf.getCellValue({ sheet: 0, row: 0, col: 1 })).toBe(1.2345678901);
  });

  it('getCellValue returns an error object for a typed #N/A, not the code string', () => {
    const hf = buildAndRestore();
    // Old expectation (spec assumption): toBe('#N/A').
    const value = hf.getCellValue({ sheet: 0, row: 0, col: 2 });
    expect(value).toBeInstanceOf(DetailedCellError);
    expect((value as DetailedCellError).type).toBe('NA');
    expect((value as DetailedCellError).value).toBe('#N/A');
  });

  it('getCellValue returns the string #N/A for the text "#N/A" (unchanged from the spec assumption)', () => {
    const hf = buildAndRestore();
    expect(hf.getCellValue({ sheet: 0, row: 0, col: 3 })).toBe('#N/A');
  });

  it('getCellSerialized equals the exact content used to load each constant', () => {
    const hf = buildAndRestore();
    loaded.forEach((content, col) => {
      expect(hf.getCellSerialized({ sheet: 0, row: 0, col })).toBe(content);
    });
  });

  it('getCellSerialized separates a typed #N/A from the text "#N/A"', () => {
    const hf = buildAndRestore();
    expect(hf.getCellSerialized({ sheet: 0, row: 0, col: 2 })).not.toBe(
      hf.getCellSerialized({ sheet: 0, row: 0, col: 3 }),
    );
  });

  it('getCellSerialized returns the load content for booleans, apostrophe text, empty text and an empty cell', () => {
    const contents: RawCellContent[] = [true, false, "'abc", "'123", "'", "'=1+1", null];
    const hf = HyperFormula.buildFromSheets({ Sheet1: [contents] }, config);
    contents.forEach((content, col) => {
      expect(hf.getCellSerialized({ sheet: 0, row: 0, col })).toBe(content);
    });
  });
});

describe('PR #19 review round 3, blocking 3', () => {
  it('a #NULL! constant loaded as its code string is text, so B1 = A1 is text and not an error of type NULL', () => {
    const hf = HyperFormula.buildFromSheets({ Sheet1: [['#NULL!', '=A1']] }, config);
    // Old expectation (spec assumption): B1 is a DetailedCellError whose type is 'NULL'.
    const a1 = { sheet: 0, row: 0, col: 0 };
    const b1 = { sheet: 0, row: 0, col: 1 };
    expect(hf.getCellValue(a1)).toBe('#NULL!');
    expect(hf.getCellValueType(a1)).toBe('STRING');
    expect(hf.getCellValue(b1)).toBe('#NULL!');
    expect(hf.getCellValueType(b1)).toBe('STRING');
    expect(hf.getCellSerialized(a1)).toBe('#NULL!');
  });

  it('the error literal =#NULL! is a parse error in the engine, so it cannot be used to load a #NULL! constant', () => {
    const hf = HyperFormula.buildFromSheets({ Sheet1: [['=#NULL!']] }, config);
    const value = hf.getCellValue({ sheet: 0, row: 0, col: 0 });
    expect(value).toBeInstanceOf(DetailedCellError);
    expect((value as DetailedCellError).type).toBe('ERROR');
    expect((value as DetailedCellError).message).toBe('Parsing error. Unknown error literal');
  });

  it('a formula over a #NULL! constant sees text: ISERROR is false and ISTEXT is true', () => {
    const hf = HyperFormula.buildFromSheets(
      { Sheet1: [['#NULL!', '=ISERROR(A1)', '=ISTEXT(A1)']] },
      config,
    );
    expect(hf.getCellValue({ sheet: 0, row: 0, col: 1 })).toBe(false);
    expect(hf.getCellValue({ sheet: 0, row: 0, col: 2 })).toBe(true);
  });
});
