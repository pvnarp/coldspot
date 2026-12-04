import { describe, expect, it } from 'vitest';
import { noNumberFormats } from '../number/source';
import type { BrokenDetail, Rule, RuleResult } from '../types';
import { whyLine } from './whyLine';

// PR #87 fix round 1, Codex finding 8 (spec 3 task 13.4; Requirement 11.8). The Why_Line writes the
// same figures as the detail lines, so a tie of two decimals is written in full there too.
// Limit: pure values, no engine.

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Tracker', address });
const num = (value: number): { kind: 'number'; value: number } => ({ kind: 'number', value });

const refund: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: cell('M21'),
    base: { cell: cell('B19') },
    refund: cell('B20'),
    rebooking: cell('B21'),
    money: true,
  },
};
const direction: Rule = {
  id: 1,
  revision: 0,
  spec: { kind: 'direction', input: { cell: cell('B2') }, watched: cell('C8') },
};

function resultOf(detail: BrokenDetail): RuleResult {
  return { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 3, broken: detail };
}

describe('whyLine keeps the precision fallback of Requirement 11.8', () => {
  it('writes an Offsetting_Pair tie in full', () => {
    const result = resultOf({
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(100) },
      actual: num(100.001953125),
    });
    expect(whyLine(refund, result, undefined, noNumberFormats)).toBe(
      'Tracker!M21 was $100 before the refund and $100.001953125 after the refund and rebooking.',
    );
  });

  it('writes a gap that reads $0.00 in full', () => {
    const result = resultOf({
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(100.004) },
      actual: num(100.006),
    });
    expect(whyLine(refund, result, undefined, noNumberFormats)).toBe(
      'Tracker!M21 was $100.004 before the refund and $100.006 after the refund and rebooking.',
    );
  });

  it('writes a Breaking_Pair tie in full', () => {
    const result = resultOf({
      cell: cell('C8'),
      inputs: [{ cell: cell('B2'), value: 5 }],
      pair: { from: 4, raised: 5 },
      expected: { kind: 'notBelow', value: 0.3 },
      actual: num(0.1 + 0.2),
    });
    expect(whyLine(direction, result, undefined, noNumberFormats)).toBe(
      'Tracker!C8 went down from 0.3 to 0.30000000000000004 when Tracker!B2 rose from 4.00 to 5.00.',
    );
  });

  it('leaves figures that already differ as they were', () => {
    const result = resultOf({
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(100) },
      actual: num(200.5),
    });
    expect(whyLine(refund, result, undefined, noNumberFormats)).toBe(
      'Tracker!M21 was $100.00 before the refund and $200.50 after the refund and rebooking.',
    );
  });
});
