import { describe, expect, it } from 'vitest';
import type { NumberFormatSource } from '../number/source';
import { noNumberFormats } from '../number/source';
import type { ResolvedBinding, ResolvedCell, ResolvedInput } from '../types';
import { ruleSentence } from './ruleSentence';

const cell = (sheet: string, address: string): ResolvedCell => ({ sheet, address });
const input = (sheet: string, address: string): ResolvedInput => ({
  cell: cell(sheet, address),
  load: 1,
  probe: { min: 0, max: 10, resolution: 1 },
});

describe('ruleSentence', () => {
  it('writes the Resort_Pattern sentence with the block corner and no sheet on the second', () => {
    const b: ResolvedBinding = {
      kind: 'resort',
      watched: cell('Sheet1', 'E12'),
      block: {
        sheet: 'Sheet1',
        topLeft: 'A2',
        bottomRight: 'C20',
        rows: 19,
        cols: 3,
        cells: [],
        loads: [],
      },
    };
    expect(ruleSentence(b, noNumberFormats)).toBe(
      'Sheet1!E12 should stay the same when the rows of Sheet1!A2:C20 are re-sorted.',
    );
  });

  it('writes the Resort_Pattern sentence with a quoted sheet name', () => {
    const b: ResolvedBinding = {
      kind: 'resort',
      watched: cell('My Sheet', 'E12'),
      block: {
        sheet: 'My Sheet',
        topLeft: 'A2',
        bottomRight: 'C20',
        rows: 19,
        cols: 3,
        cells: [],
        loads: [],
      },
    };
    expect(ruleSentence(b, noNumberFormats)).toBe(
      "'My Sheet'!E12 should stay the same when the rows of 'My Sheet'!A2:C20 are re-sorted.",
    );
  });

  const offsetting: ResolvedBinding = {
    kind: 'offsetting',
    watched: cell('Sheet1', 'F2'),
    base: input('Sheet1', 'B2'),
    refund: cell('Sheet1', 'B3'),
    rebooking: cell('Sheet1', 'B4'),
    refundLoad: 0,
    rebookingLoad: 0,
    refundAmount: { min: 0, max: 100, resolution: 1 },
  };

  it('writes the Offsetting_Pair_Pattern sentence', () => {
    expect(ruleSentence(offsetting, noNumberFormats)).toBe(
      'Sheet1!F2 should stay the same when Sheet1!B3 refunds an amount and Sheet1!B4 rebooks the same amount, with Sheet1!B2 as the base.',
    );
  });

  it('writes the Direction_Rule sentence', () => {
    const b: ResolvedBinding = {
      kind: 'direction',
      input: input('Sheet1', 'B2'),
      watched: cell('Sheet1', 'E12'),
    };
    expect(ruleSentence(b, noNumberFormats)).toBe(
      'Sheet1!E12 should never go down when Sheet1!B2 goes up.',
    );
  });

  const bounds: ResolvedBinding = {
    kind: 'bounds',
    watched: cell('Sheet1', 'D5'),
    lower: 0,
    upper: 1234.5,
    inputs: [input('Sheet1', 'B2'), input('Data', 'C3')],
  };

  it('writes the Bounds_Rule sentence with Plain_Numbers when no format is given', () => {
    expect(ruleSentence(bounds, noNumberFormats)).toBe(
      'Sheet1!D5 should stay between 0.00 and 1,234.50, inclusive, when Sheet1!B2 and Data!C3 change.',
    );
  });

  it('writes the Bounds_Rule limits in the format of the Watched_Cell', () => {
    const fmt: NumberFormatSource = {
      formatOf: (sheet, address) => (sheet === 'Sheet1' && address === 'D5' ? '$#,##0.00' : undefined),
    };
    expect(ruleSentence(bounds, fmt)).toBe(
      'Sheet1!D5 should stay between $0.00 and $1,234.50, inclusive, when Sheet1!B2 and Data!C3 change.',
    );
  });

  it('writes the Totals_Rule sentence with three Row_Cells in order', () => {
    const b: ResolvedBinding = {
      kind: 'totals',
      total: cell('Sheet1', 'E10'),
      rows: [cell('Sheet1', 'E9'), cell('Sheet1', 'E2'), cell('Sheet1', 'E5')],
      inputs: [input('Sheet1', 'B2')],
    };
    expect(ruleSentence(b, noNumberFormats)).toBe(
      'Sheet1!E10 should equal the sum of Sheet1!E9, Sheet1!E2 and Sheet1!E5 when Sheet1!B2 change.',
    );
  });

  it('gives the same text when the same rule is built twice', () => {
    expect(ruleSentence(bounds, noNumberFormats)).toBe(ruleSentence(bounds, noNumberFormats));
    expect(ruleSentence(offsetting, noNumberFormats)).toBe(
      ruleSentence({ ...offsetting }, noNumberFormats),
    );
  });
});
