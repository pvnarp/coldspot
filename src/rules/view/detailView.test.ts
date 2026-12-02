import { describe, expect, it } from 'vitest';
import { noNumberFormats } from '../number/source';
import type { BrokenDetail, ResolvedBinding, Rule, RuleResult, RuleSpec } from '../types';
import { detailView } from './detailView';
import { NOT_PROOF_SENTENCE } from './ruleView';

// Task 16.5 (Requirements 11.2, 11.8, 11.9, 11.10, 11.11, 13.1 to 13.5, 13.7, 13.13, 13.14). A flagged
// offsetting result, a Breaking_Pair, a Bounds and a Totals result, a tie that switches to
// Precise_Text with and without "$", a Probe_Range step of 0.001, and the singular "scenario".
// Limit: pure values and literal bindings, no engine.

const cell = (sheet: string, address: string): { sheet: string; address: string } => ({ sheet, address });
const num = (value: number): { kind: 'number'; value: number } => ({ kind: 'number', value });
const probe = { min: 10_000_000, max: 20_000_000, resolution: 1_000_000 };

const OFFSET_SPEC: RuleSpec = {
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched: cell('Tracker', 'M21'),
  base: { cell: cell('Tracker', 'B19'), probe },
  refund: cell('Tracker', 'B20'),
  rebooking: cell('Tracker', 'B21'),
  refundAmount: { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 },
  money: true,
};
const OFFSET_BINDING: ResolvedBinding = {
  kind: 'offsetting',
  watched: cell('Tracker', 'M21'),
  base: { cell: cell('Tracker', 'B19'), load: 12_000_000, probe },
  refund: cell('Tracker', 'B20'),
  rebooking: cell('Tracker', 'B21'),
  refundLoad: 0,
  rebookingLoad: 0,
  refundAmount: { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 },
};

function rule(spec: RuleSpec): Rule {
  return { id: 1, revision: 0, spec };
}
function broken(detail: BrokenDetail, scenariosTried = 2000): RuleResult {
  return { ruleId: 1, revision: 0, status: 'broken', scenariosTried, broken: detail };
}
function view(r: Rule, result: RuleResult, binding: ResolvedBinding | undefined): NonNullable<ReturnType<typeof detailView>> {
  const out = detailView(r, result, binding, noNumberFormats);
  if (out === null) throw new Error('no detail view');
  return out;
}

const HERO = broken({
  cell: cell('Tracker', 'M21'),
  inputs: [
    { cell: cell('Tracker', 'B19'), value: 10_000_000 },
    { cell: cell('Tracker', 'B20'), value: -5_000_000 },
    { cell: cell('Tracker', 'B21'), value: 5_000_000 },
  ],
  expected: { kind: 'observed', value: num(6701.925706) },
  actual: num(10052.888559),
});

describe('detailView: a flagged offsetting result', () => {
  const v = view(rule(OFFSET_SPEC), HERO, OFFSET_BINDING);

  it('names the figures for what they are, as Money_Numbers', () => {
    expect(v.expectedLabel).toBe('pay before the refund');
    expect(v.actualLabel).toBe('pay after the refund and rebooking');
    expect(v.expected).toBe('$6,701.93');
    expect(v.actual).toBe('$10,052.89');
    expect(v.offBy).toBe('$3,350.96');
  });

  it('writes the heading, the broken cell and the Why_Line', () => {
    expect(v.heading).toContain('Tracker!M21');
    expect(v.brokenAt).toBe('Broken at Tracker!M21');
    expect(v.why).toBe('Tracker!M21 was $6,701.93 before the refund and $10,052.89 after the refund and rebooking.');
  });

  it('puts the Base_Cell at X and the other two at 0 on the before side, the Breaking_Input after', () => {
    expect(v.compare.before.title).toBe('before');
    expect(v.compare.after.title).toBe('after');
    expect(v.compare.before.rows).toEqual([
      { label: 'Tracker!B19', value: '$10,000,000.00' },
      { label: 'Tracker!B20', value: '$0.00' },
      { label: 'Tracker!B21', value: '$0.00' },
    ]);
    expect(v.compare.after.rows).toEqual([
      { label: 'Tracker!B19', value: '$10,000,000.00' },
      { label: 'Tracker!B20', value: '-$5,000,000.00' },
      { label: 'Tracker!B21', value: '$5,000,000.00' },
    ]);
    expect(v.compare.before.watched).toEqual({ label: 'Tracker!M21', value: '$6,701.93' });
    expect(v.compare.after.watched).toEqual({ label: 'Tracker!M21', value: '$10,052.89' });
  });

  it('keeps the Breaking_Input lines, the not-a-proof sentence and the Copy_Text blocks', () => {
    expect(v.inputs).toEqual([
      'Tracker!B19 set to $10,000,000.00',
      'Tracker!B20 set to -$5,000,000.00',
      'Tracker!B21 set to $5,000,000.00',
    ]);
    expect(v.narrowingNote).toBeNull();
    expect(v.notAProof).toBe(NOT_PROOF_SENTENCE);
    expect(v.copyText).toBe('Tracker!B19 = 10000000\nTracker!B20 = -5000000\nTracker!B21 = 5000000');
  });

  it('writes the Tried_Strip with every Probe_Range number as Precise_Text and no "$"', () => {
    expect(v.tried.heading).toBe('Coldspot tried 2,000 scenarios.');
    expect(v.tried.lines).toEqual([
      'Tracker!B19: from 10,000,000 to 20,000,000 in steps of 1,000,000',
      'Refund amounts: from 5,000,000 to 10,000,000 in steps of 1,000,000',
    ]);
    expect(v.tried.other).toBe('Other inputs were not tried.');
    expect(v.tried.note).toBeNull();
  });

  it('never says what the sheet should pay', () => {
    expect(JSON.stringify(v).toLowerCase()).not.toContain('should pay');
  });
});

describe('detailView: a Breaking_Pair', () => {
  const spec: RuleSpec = {
    kind: 'direction',
    input: { cell: cell('Statement', 'B2'), probe: { min: 0, max: 200_000, resolution: 1 } },
    watched: cell('Statement', 'C8'),
  };
  const binding: ResolvedBinding = {
    kind: 'direction',
    input: { cell: cell('Statement', 'B2'), load: 50_000, probe: { min: 0, max: 200_000, resolution: 0.001 } },
    watched: cell('Statement', 'C8'),
  };
  const result = broken({
    cell: cell('Statement', 'C8'),
    inputs: [{ cell: cell('Statement', 'B2'), value: 100_001 }],
    pair: { from: 100_000, raised: 100_001 },
    expected: { kind: 'notBelow', value: 9000 },
    actual: num(0.12),
    note: 'pairNotNarrowed',
  });
  const v = view(rule(spec), result, binding);

  it('uses Expected and Actual, and the planted figures', () => {
    expect(v.expectedLabel).toBe('Expected');
    expect(v.actualLabel).toBe('Actual');
    expect(v.expected).toBe('not below 9,000.00');
    expect(v.actual).toBe('0.12');
    expect(v.offBy).toBe('8,999.88');
    expect(v.inputs).toEqual(['Statement!B2 raised to 100,001.00 (from 100,000.00)']);
  });

  it('has the input at the from value before and at the raised value after', () => {
    expect(v.compare.before.rows).toEqual([{ label: 'Statement!B2', value: '100,000.00' }]);
    expect(v.compare.after.rows).toEqual([{ label: 'Statement!B2', value: '100,001.00' }]);
    expect(v.compare.before.watched).toEqual({ label: 'Statement!C8', value: '9,000.00' });
    expect(v.compare.after.watched).toEqual({ label: 'Statement!C8', value: '0.12' });
  });

  it('gives two Copy_Text blocks, from then raised', () => {
    expect(v.copyText).toBe('Statement!B2 = 100000\n\nStatement!B2 = 100001');
  });

  it('writes a Probe_Range step of 0.001 as 0.001 and shows the Not_Narrowed_Note in both places', () => {
    expect(v.tried.lines).toEqual(['Statement!B2: from 0 to 200,000 in steps of 0.001']);
    expect(v.narrowingNote).toBe('The pair was not narrowed to neighbouring values.');
    expect(v.tried.note).toBe('The pair was not narrowed to neighbouring values.');
  });
});

describe('detailView: a Bounds and a Totals result', () => {
  it('Bounds: the load value on the before side, no before value for the Watched_Cell', () => {
    const spec: RuleSpec = {
      kind: 'bounds',
      watched: cell('S', 'B1'),
      lower: 1,
      upper: 5,
      inputs: [{ target: { sheet: 'S', range: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } }],
    };
    const binding: ResolvedBinding = {
      kind: 'bounds',
      watched: cell('S', 'B1'),
      lower: 1,
      upper: 5,
      inputs: [{ cell: cell('S', 'A1'), load: 2, probe: { min: 0, max: 10, resolution: 1 } }],
    };
    const v = view(
      rule(spec),
      broken({
        cell: cell('S', 'B1'),
        inputs: [{ cell: cell('S', 'A1'), value: 9 }],
        expected: { kind: 'between', lower: 1, upper: 5 },
        actual: num(7.5),
      }),
      binding,
    );
    expect(v.expected).toBe('between 1.00 and 5.00');
    expect(v.actual).toBe('7.50');
    expect(v.offBy).toBe('2.50');
    expect(v.why).toBe('S!B1 was 7.50, outside 1.00 to 5.00.');
    expect(v.compare.before.rows).toEqual([{ label: 'S!A1', value: '2.00' }]);
    expect(v.compare.before.watched).toBeNull();
    expect(v.compare.after.rows).toEqual([{ label: 'S!A1', value: '9.00' }]);
    expect(v.compare.after.watched).toEqual({ label: 'S!B1', value: '7.50' });
  });

  it('Totals: the sum, the Off_By, and no Off_By when the rows cannot be added', () => {
    const spec: RuleSpec = {
      kind: 'totals',
      total: cell('S', 'B9'),
      rows: [{ sheet: 'S', range: 'B1:B8' }],
      inputs: [{ target: { sheet: 'S', range: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } }],
    };
    const summed = view(
      rule(spec),
      broken({
        cell: cell('S', 'B9'),
        inputs: [{ cell: cell('S', 'A1'), value: 3 }],
        expected: { kind: 'sum', value: 100 },
        actual: num(90.5),
      }),
      undefined,
    );
    expect(summed.expected).toBe('100.00');
    expect(summed.offBy).toBe('9.50');
    expect(summed.heading).toBe('Rule 1');
    expect(summed.why).toBe('S!B9 was 90.50, but its rows add up to 100.00.');
    // No binding: no load values, so no before rows and no Tried_Strip lines.
    expect(summed.compare.before.rows).toEqual([]);
    expect(summed.tried.lines).toEqual([]);

    const none = view(
      rule(spec),
      broken({
        cell: cell('S', 'B9'),
        inputs: [{ cell: cell('S', 'A1'), value: 3 }],
        expected: { kind: 'notCalculable', cell: cell('S', 'B2'), got: { kind: 'text', value: 'n/a' } },
        actual: num(5),
      }),
      undefined,
    );
    expect(none.offBy).toBeNull();
    expect(none.why).toBe('S!B9 was 5.00, but its rows cannot be added: S!B2 gives n/a.');
  });
});

describe('detailView: a tie of two decimals', () => {
  const direct = (money: boolean, expected: number, actual: number): ReturnType<typeof view> =>
    view(
      rule({ ...OFFSET_SPEC, money }),
      broken({
        cell: cell('Tracker', 'M21'),
        inputs: [{ cell: cell('Tracker', 'B19'), value: 1 }],
        expected: { kind: 'observed', value: num(expected) },
        actual: num(actual),
      }),
      undefined,
    );

  it('writes expected, actual and Off_By as Precise_Text with "$" for a flagged rule', () => {
    // 2^-9 is exact in binary, so the Off_By text is exact too.
    const v = direct(true, 100, 100.001953125);
    expect(v.expected).toBe('$100');
    expect(v.actual).toBe('$100.001953125');
    expect(v.offBy).toBe('$0.001953125');
  });

  it('writes them with no "$" for an unflagged rule', () => {
    const spec: RuleSpec = {
      kind: 'totals',
      total: cell('S', 'B9'),
      rows: [{ sheet: 'S', range: 'B1:B8' }],
      inputs: [{ target: { sheet: 'S', range: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } }],
    };
    const v = view(
      rule(spec),
      broken({
        cell: cell('S', 'B9'),
        inputs: [],
        expected: { kind: 'sum', value: 0.3 },
        actual: num(0.1 + 0.2),
      }),
      undefined,
    );
    // Both read 0.30 as Plain_Numbers, so both are written in full.
    expect(v.expected).toBe('0.3');
    expect(v.actual).toBe('0.30000000000000004');
    expect(v.offBy).toBe('0.00000000000000005551115123125783');
  });

  it('keeps the two-decimal text when the two figures already differ', () => {
    const v = direct(true, 100, 200.5);
    expect(v.expected).toBe('$100.00');
    expect(v.actual).toBe('$200.50');
  });
});

describe('detailView: the Tried_Strip count', () => {
  it('writes "scenario" for 1 and groups thousands otherwise', () => {
    const detail: BrokenDetail = {
      cell: cell('Tracker', 'M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(1) },
      actual: num(2),
    };
    expect(view(rule(OFFSET_SPEC), broken(detail, 1), undefined).tried.heading).toBe('Coldspot tried 1 scenario.');
    expect(view(rule(OFFSET_SPEC), broken(detail, 2001), undefined).tried.heading).toBe('Coldspot tried 2,001 scenarios.');
  });
});

describe('detailView: no view', () => {
  it('is null for a result that is not the current Broken result with detail', () => {
    const holds: RuleResult = { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 3 };
    expect(detailView(rule(OFFSET_SPEC), holds, undefined, noNumberFormats)).toBeNull();
    expect(detailView(rule(OFFSET_SPEC), null, undefined, noNumberFormats)).toBeNull();
    expect(detailView(rule(OFFSET_SPEC), { ...HERO, revision: 9 }, undefined, noNumberFormats)).toBeNull();
  });
});
