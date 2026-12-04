import { describe, expect, it } from 'vitest';
import { buildCellIndex } from '../cellIndex';
import { noNumberFormats } from '../number/source';
import type { RuleEntry } from '../state/rulesState';
import type { Rule, RuleResult } from '../types';
import type { WorkbookModel } from '../../model/workbook';
import { detailView } from './detailView';
import { sheetLabel } from './sheetLabel';
import { meansSentence, verdictOf } from './verdictSentence';

// Requirement 34, criterion 1 (J2). Limit: literal fixtures; the sheet is invented.

const cell = (sheet: string, address: string): { sheet: string; address: string } => ({ sheet, address });
const probe = { min: 10_000_000, max: 20_000_000, resolution: 1_000_000 };

function model(withLabel: boolean): WorkbookModel {
  return {
    fileName: 'book.xlsx',
    date1904: false,
    names: [],
    externalLinks: [],
    sheets: [
      {
        name: 'Tracker',
        visibility: 'visible',
        cells: [
          ...(withLabel ? [{ address: 'M18', kind: 'constant' as const, value: { type: 'text' as const, value: 'Cumulative commission' } }] : []),
          { address: 'B19', kind: 'constant' as const, value: { type: 'number' as const, value: 1 } },
          { address: 'M21', kind: 'formula' as const, formula: 'B19' },
        ],
      },
    ],
  };
}

const RULE: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: cell('Tracker', 'M21'),
    base: { cell: cell('Tracker', 'B19'), probe },
    refund: cell('Tracker', 'B20'),
    rebooking: cell('Tracker', 'B21'),
    refundAmount: { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 },
    money: true,
  },
};

function result(actual: number): RuleResult {
  return {
    ruleId: 1,
    revision: 0,
    status: 'broken',
    scenariosTried: 78,
    broken: {
      cell: cell('Tracker', 'M21'),
      inputs: [
        { cell: cell('Tracker', 'B19'), value: 10_000_000 },
        { cell: cell('Tracker', 'B20'), value: -5_000_000 },
        { cell: cell('Tracker', 'B21'), value: 5_000_000 },
      ],
      expected: { kind: 'observed', value: { kind: 'number', value: 6701.925706 } },
      actual: { kind: 'number', value: actual },
      note: 'noNarrowing',
    },
  };
}

const entry = (actual: number): RuleEntry => ({ rule: RULE, result: result(actual) });

describe('sheetLabel', () => {
  it('takes the nearest text above the cell in its column', () => {
    expect(sheetLabel(model(true), 'Tracker', 'M21')).toBe('Cumulative commission');
  });

  it('gives null when the sheet holds no text for the cell, and for an unknown sheet or address', () => {
    expect(sheetLabel(model(false), 'Tracker', 'M21')).toBeNull();
    expect(sheetLabel(model(true), 'Nope', 'M21')).toBeNull();
    expect(sheetLabel(model(true), 'Tracker', 'not an address')).toBeNull();
  });

  it('falls back to the nearest text to the left in the row, and skips a long note', () => {
    const m = model(false);
    m.sheets[0]?.cells.unshift({ address: 'A21', kind: 'constant', value: { type: 'text', value: 'Pay:' } });
    expect(sheetLabel(m, 'Tracker', 'M21')).toBe('Pay');
    const long = model(false);
    long.sheets[0]?.cells.unshift({ address: 'M2', kind: 'constant', value: { type: 'text', value: 'x'.repeat(60) } });
    expect(sheetLabel(long, 'Tracker', 'M21')).toBeNull();
  });
});

describe('verdictOf for an Offsetting_Pair rule', () => {
  const index = buildCellIndex(model(true));

  it('builds the sentence from the finding and the sheet label', () => {
    const v = verdictOf(model(true), [entry(10052.888559)], index, noNumberFormats);
    expect(v.headline).toBe('1 of 1 rule broke.');
    expect(v.means).toBe(
      'Cumulative commission in Tracker!M21 goes up by $3,350.96 when a $5,000,000.00 sale is refunded and then rebooked.',
    );
    expect(v.sentence).toBe(`${v.headline} ${v.means}`);
    expect(v.small).toBe(detailView(RULE, result(10052.888559), undefined, noNumberFormats)?.heading);
  });

  it('says "goes down" when the actual value is below the expected one', () => {
    const v = verdictOf(model(true), [entry(3000)], index, noNumberFormats);
    expect(v.means).toMatch(/ goes down by \$3,701\.93 when a \$5,000,000\.00 sale/);
  });

  it('leaves the label and its "in" out when the sheet holds none, and hard-codes no word', () => {
    const v = verdictOf(model(false), [entry(10052.888559)], buildCellIndex(model(false)), noNumberFormats);
    expect(v.means?.startsWith('Tracker!M21 goes up by')).toBe(true);
    expect(v.means).not.toMatch(/\bPay\b/);
  });

  it('counts the rules and uses the plural', () => {
    const holds: RuleEntry = { rule: { ...RULE, id: 2 }, result: { ruleId: 2, revision: 0, status: 'holds', scenariosTried: 5 } };
    const v = verdictOf(model(true), [entry(10052.888559), holds, holds], index, noNumberFormats);
    expect(v.headline).toBe('1 of 3 rules broke.');
    const none = verdictOf(model(true), [holds, holds], index, noNumberFormats);
    expect(none.sentence).toBe('0 of 2 rules broke.');
    expect(none.means).toBeNull();
    expect(none.small).toBeNull();
  });

  it('gives no means sentence for a result that is not Broken', () => {
    expect(meansSentence(RULE, null, null, model(true))).toBeNull();
  });
});
