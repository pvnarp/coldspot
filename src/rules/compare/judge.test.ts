/**
 * Unit tests for the judging functions (Requirement 9, criteria 5 to 10).
 */
import { describe, expect, it } from 'vitest';
import type { ResolvedCell } from '../types';
import { judgeBounds, judgeDirectionPair, judgeTotals, judgeUnchanged } from './judge';
import type { Observed } from './observed';

const num = (value: number): Observed => ({ kind: 'number', value });
const text = (value: string): Observed => ({ kind: 'text', value });
const err = (code: '#N/A' | '#DIV/0!'): Observed => ({ kind: 'error', code });
const empty: Observed = { kind: 'empty' };
const cell = (address: string): ResolvedCell => ({ sheet: 'Sheet1', address });

describe('judgeDirectionPair', () => {
  it('breaks when the higher output is lower by more than the tolerance', () => {
    expect(judgeDirectionPair(num(100), num(90))).toEqual({
      broken: true,
      expected: { kind: 'notBelow', value: 100 },
      actual: num(90),
    });
  });

  it('holds when the output rises or stays', () => {
    expect(judgeDirectionPair(num(100), num(100)).broken).toBe(false);
    expect(judgeDirectionPair(num(100), num(101)).broken).toBe(false);
  });

  it('holds at exactly the tolerance and breaks just beyond it', () => {
    // The difference is compared as written (design Decision R8). 1 - (1 - 0.000001) is just above
    // 0.000001 in floating point, so that first case broke; it now uses an exact difference (PR #48
    // review round 1, blocking 1).
    expect(judgeDirectionPair(num(0.000001), num(0)).broken).toBe(false);
    expect(judgeDirectionPair(num(1), num(1 - 0.0000011)).broken).toBe(true);
  });

  it('breaks with the value as actual when the higher output is not a number', () => {
    for (const v of [text('x'), { kind: 'boolean', value: true } as Observed, empty, err('#N/A')]) {
      expect(judgeDirectionPair(num(1), v)).toEqual({
        broken: true,
        expected: { kind: 'aNumber' },
        actual: v,
      });
    }
  });

  it('does not judge a pair whose lower output is not a number', () => {
    // That output breaks its own scenario (judgeDirectionOutput), so the pair judge refuses it
    // instead of saying the pair holds (PR #48 review round 1, should fix 1).
    expect(() => judgeDirectionPair(text('x'), num(1))).toThrow(RangeError);
  });
});

describe('judgeBounds', () => {
  const expected = { kind: 'between', lower: 0, upper: 10 };

  it('breaks below and above', () => {
    expect(judgeBounds(num(-1), 0, 10)).toEqual({ broken: true, expected, actual: num(-1) });
    expect(judgeBounds(num(11), 0, 10)).toEqual({ broken: true, expected, actual: num(11) });
  });

  it('holds inside, on the edges and within the tolerance', () => {
    expect(judgeBounds(num(5), 0, 10).broken).toBe(false);
    expect(judgeBounds(num(0), 0, 10).broken).toBe(false);
    expect(judgeBounds(num(10), 0, 10).broken).toBe(false);
    expect(judgeBounds(num(10.0000005), 0, 10).broken).toBe(false);
    expect(judgeBounds(num(10.0000011), 0, 10).broken).toBe(true);
    expect(judgeBounds(num(-0.0000011), 0, 10).broken).toBe(true);
  });

  it('breaks on a non-number with that value as actual', () => {
    expect(judgeBounds(err('#DIV/0!'), 0, 10)).toEqual({
      broken: true,
      expected,
      actual: err('#DIV/0!'),
    });
    expect(judgeBounds(text('a'), 0, 10).broken).toBe(true);
    expect(judgeBounds(empty, 0, 10).broken).toBe(true);
  });
});

describe('judgeTotals', () => {
  const rows = (...values: Observed[]): { cell: ResolvedCell; value: Observed }[] =>
    values.map((value, i) => ({ cell: cell(`A${i + 1}`), value }));

  it('holds when the total equals the sum, and breaks when it differs', () => {
    expect(judgeTotals(rows(num(1), num(2)), num(3)).broken).toBe(false);
    // Test fix: 3.000001 - 3 is 1.0000000000287557e-6 in doubles, just over the tolerance, so it
    // is not a valid "within tolerance" case. Use 0.0000005 inside the tolerance instead.
    expect(judgeTotals(rows(num(1), num(2)), num(3.0000005)).broken).toBe(false);
    expect(judgeTotals(rows(num(1), num(2)), num(4))).toEqual({
      broken: true,
      expected: { kind: 'sum', value: 3 },
      actual: num(4),
    });
    expect(judgeTotals(rows(num(1), num(2)), num(3.0000011)).broken).toBe(true);
  });

  it('counts an empty Row_Cell as 0', () => {
    expect(judgeTotals(rows(num(1), empty), num(1)).broken).toBe(false);
  });

  it('names the first Row_Cell that is an error, text or a boolean', () => {
    const r = judgeTotals(rows(num(1), err('#N/A'), text('x')), num(1));
    expect(r).toEqual({
      broken: true,
      expected: { kind: 'notCalculable', cell: cell('A2'), got: err('#N/A') },
      actual: num(1),
    });
    const b: Observed = { kind: 'boolean', value: false };
    const r2 = judgeTotals(rows(b, err('#N/A')), num(0));
    expect(r2.broken && r2.expected).toEqual({ kind: 'notCalculable', cell: cell('A1'), got: b });
  });

  it('breaks when the Total_Cell is not a number', () => {
    expect(judgeTotals(rows(num(1)), err('#N/A'))).toEqual({
      broken: true,
      expected: { kind: 'sum', value: 1 },
      actual: err('#N/A'),
    });
    expect(judgeTotals(rows(num(0)), empty).broken).toBe(true);
  });

  it('sums no rows to 0', () => {
    expect(judgeTotals([], num(0)).broken).toBe(false);
  });
});

describe('judgeUnchanged', () => {
  it('holds when the changed output equals the Reference', () => {
    expect(judgeUnchanged(num(5), num(5.0000005)).broken).toBe(false);
    expect(judgeUnchanged(text('a'), text('a')).broken).toBe(false);
  });

  it('breaks when it differs, with the Reference as expected', () => {
    expect(judgeUnchanged(num(6), num(5))).toEqual({
      broken: true,
      expected: { kind: 'observed', value: num(5) },
      actual: num(6),
    });
    expect(judgeUnchanged(text('A'), text('a')).broken).toBe(true);
  });

  it('holds for the same error code in both runs, and breaks for another', () => {
    expect(judgeUnchanged(err('#N/A'), err('#N/A')).broken).toBe(false);
    expect(judgeUnchanged(err('#DIV/0!'), err('#N/A')).broken).toBe(true);
    expect(judgeUnchanged(err('#N/A'), num(1)).broken).toBe(true);
  });
});
