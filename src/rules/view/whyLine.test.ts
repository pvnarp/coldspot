import { describe, expect, it } from 'vitest';
import { noNumberFormats, type NumberFormatSource } from '../number/source';
import type { BrokenDetail, ResolvedBinding, ResolvedCell, Rule, RuleResult } from '../types';
import { REFUND_NAMES, whyLine } from './whyLine';

const W: ResolvedCell = { sheet: 'Sheet1', address: 'E12' };
const A1: ResolvedCell = { sheet: 'Sheet1', address: 'A1' };
const B2: ResolvedCell = { sheet: 'Sheet1', address: 'B2' };
const cellIn = (c: ResolvedCell): { sheet: string; address: string } => ({ sheet: c.sheet, address: c.address });

function ruleOf(spec: Rule['spec']): Rule {
  return { id: 1, revision: 0, spec };
}
function brokenResult(detail: BrokenDetail): RuleResult {
  return { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 5, broken: detail };
}

const direction = ruleOf({ kind: 'direction', input: { cell: cellIn(A1) }, watched: cellIn(W) });
const bounds = ruleOf({
  kind: 'bounds',
  watched: cellIn(W),
  lower: 0,
  upper: 10,
  inputs: [{ target: { sheet: 'Sheet1', range: 'A1' } }],
});
const totals = ruleOf({
  kind: 'totals',
  total: cellIn(W),
  rows: [{ sheet: 'Sheet1', range: 'B2:B3' }],
  inputs: [{ target: { sheet: 'Sheet1', range: 'A1' } }],
});
const moneyTotals = ruleOf({ ...totals.spec, money: true } as Rule['spec']);
const refund = ruleOf({
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched: cellIn(W),
  base: { cell: cellIn(A1) },
  refund: cellIn(B2),
  rebooking: cellIn({ sheet: 'Sheet1', address: 'C3' }),
  money: true,
});
const resort = ruleOf({
  kind: 'unchanged',
  pattern: 'resort',
  watched: cellIn(W),
  sortBlock: { sheet: 'Sheet1', range: 'A1:B5' },
});

describe('whyLine (Requirement 13, criterion 2)', () => {
  it('writes the Direction pair form', () => {
    const result = brokenResult({
      cell: W,
      inputs: [{ cell: A1, value: 100001 }],
      pair: { from: 100000, raised: 100001 },
      expected: { kind: 'notBelow', value: 9000 },
      actual: { kind: 'number', value: 0.12 },
    });
    expect(whyLine(direction, result, undefined, noNumberFormats)).toBe(
      'Sheet1!E12 went down from 9,000.00 to 0.12 when Sheet1!A1 rose from 100,000.00 to 100,001.00.',
    );
  });

  it('writes the Direction form for a result that is not a number', () => {
    const result = brokenResult({
      cell: W,
      inputs: [{ cell: A1, value: 5 }],
      expected: { kind: 'aNumber' },
      actual: { kind: 'error', code: '#DIV/0!' },
    });
    expect(whyLine(direction, result, undefined, noNumberFormats)).toBe('Sheet1!E12 gave #DIV/0! instead of a number.');
  });

  it('writes the Bounds form', () => {
    const result = brokenResult({
      cell: W,
      inputs: [{ cell: A1, value: 5 }],
      expected: { kind: 'between', lower: 0, upper: 10 },
      actual: { kind: 'number', value: 12.5 },
    });
    expect(whyLine(bounds, result, undefined, noNumberFormats)).toBe('Sheet1!E12 was 12.50, outside 0.00 to 10.00.');
  });

  it('writes the Totals form, and the not-calculable form', () => {
    const sum = brokenResult({
      cell: W,
      inputs: [],
      expected: { kind: 'sum', value: 7 },
      actual: { kind: 'number', value: 9 },
    });
    expect(whyLine(totals, sum, undefined, noNumberFormats)).toBe('Sheet1!E12 was 9.00, but its rows add up to 7.00.');
    const bad = brokenResult({
      cell: W,
      inputs: [],
      expected: { kind: 'notCalculable', cell: B2, got: { kind: 'error', code: '#N/A' } },
      actual: { kind: 'number', value: 9 },
    });
    expect(whyLine(totals, bad, undefined, noNumberFormats)).toBe(
      'Sheet1!E12 was 9.00, but its rows cannot be added: Sheet1!B2 gives #N/A.',
    );
  });

  it('writes the Resort form with the Sort_Block', () => {
    const result = brokenResult({
      cell: W,
      inputs: [],
      expected: { kind: 'observed', value: { kind: 'number', value: 3 } },
      actual: { kind: 'number', value: 4 },
    });
    expect(whyLine(resort, result, undefined, noNumberFormats)).toBe(
      'Sheet1!E12 changed from 3.00 to 4.00 when the rows of Sheet1!A1:B5 were re-sorted.',
    );
  });

  it('names the refund figures from one constant pair and writes money (11.2, 11.10)', () => {
    const result = brokenResult({
      cell: W,
      inputs: [],
      expected: { kind: 'observed', value: { kind: 'number', value: 6701.925706 } },
      actual: { kind: 'number', value: 10052.888559 },
    });
    const line = whyLine(refund, result, undefined, noNumberFormats);
    expect(line).toBe(
      'Sheet1!E12 was $6,701.93 before the refund and $10,052.89 after the refund and rebooking.',
    );
    // The sentence of Requirement 13, criterion 2 says "before the refund" and "after the refund and
    // rebooking"; the two names of the constant pair are the labels with "pay " in front.
    expect(line).toContain(REFUND_NAMES.before.replace(/^pay /, ''));
    expect(line).toContain(REFUND_NAMES.after.replace(/^pay /, ''));
    expect(REFUND_NAMES).toEqual({ before: 'pay before the refund', after: 'pay after the refund and rebooking' });
  });

  it('writes a Money_Number for a flagged Totals rule, and a cell format wins (11.7)', () => {
    const sum = brokenResult({
      cell: W,
      inputs: [],
      expected: { kind: 'sum', value: 1234.5 },
      actual: { kind: 'number', value: 1000 },
    });
    expect(whyLine(moneyTotals, sum, undefined, noNumberFormats)).toBe(
      'Sheet1!E12 was $1,000.00, but its rows add up to $1,234.50.',
    );
    const percent: NumberFormatSource = { formatOf: () => '0%' };
    expect(whyLine(moneyTotals, sum, undefined, percent)).not.toContain('$');
  });

  it('holds no "should pay" text in any form (11.11)', () => {
    const result = brokenResult({
      cell: W,
      inputs: [],
      expected: { kind: 'observed', value: { kind: 'number', value: 1 } },
      actual: { kind: 'number', value: 2 },
    });
    expect(whyLine(refund, result, undefined, noNumberFormats)?.toLowerCase()).not.toContain('should pay');
  });

  it('gives null for a rule that is not broken, a stale result, or a result with no detail', () => {
    const holds: RuleResult = { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 3 };
    expect(whyLine(direction, holds, undefined, noNumberFormats)).toBeNull();
    expect(whyLine(direction, null, undefined, noNumberFormats)).toBeNull();
    const stale = { ...brokenResult({ cell: W, inputs: [], expected: { kind: 'aNumber' }, actual: { kind: 'empty' } }), revision: 9 };
    expect(whyLine(direction, stale, undefined, noNumberFormats)).toBeNull();
    expect(whyLine(direction, { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 1 }, undefined, noNumberFormats)).toBeNull();
  });

  it('does not need the binding to resolve', () => {
    const binding: ResolvedBinding | undefined = undefined;
    const result = brokenResult({
      cell: W,
      inputs: [],
      expected: { kind: 'between', lower: 0, upper: 1 },
      actual: { kind: 'number', value: 2 },
    });
    expect(whyLine(bounds, result, binding, noNumberFormats)).not.toBeNull();
  });
});
