import { describe, expect, it } from 'vitest';
import { noNumberFormats } from '../number/source';
import type { BrokenDetail, ResolvedBinding, Rule, RuleResult, RuleSpec } from '../types';
import { detailView } from './detailView';
import type { DetailView } from './detailView';

// PR #87 fix round 1, Codex findings 1 and 2 on `detailView` (spec 3 tasks 16.5 and 16.6; Requirements
// 11.8 and 13.5). Limit: pure values and literal bindings, no engine.

const cell = (sheet: string, address: string): { sheet: string; address: string } => ({ sheet, address });
const num = (value: number): { kind: 'number'; value: number } => ({ kind: 'number', value });

function rule(spec: RuleSpec): Rule {
  return { id: 1, revision: 0, spec };
}
function broken(detail: BrokenDetail): RuleResult {
  return { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 10, broken: detail };
}
function view(r: Rule, result: RuleResult, binding: ResolvedBinding | undefined): DetailView {
  const out = detailView(r, result, binding, noNumberFormats);
  if (out === null) throw new Error('no detail view');
  return out;
}

describe('Finding 1: a Resort load value is written as text, not left as a ConstantValue object', () => {
  const spec: RuleSpec = {
    kind: 'unchanged',
    pattern: 'resort',
    watched: cell('S', 'D1'),
    sortBlock: { sheet: 'S', range: 'A1:A3' },
  };
  const binding: ResolvedBinding = {
    kind: 'resort',
    watched: cell('S', 'D1'),
    block: {
      sheet: 'S',
      topLeft: 'A1',
      bottomRight: 'A3',
      rows: 3,
      cols: 1,
      cells: [cell('S', 'A1'), cell('S', 'A2'), cell('S', 'A3')],
      loads: [
        { type: 'number', value: 1 },
        { type: 'text', value: 'abc' },
        { type: 'boolean', value: true },
      ],
    },
  };
  const result = broken({
    cell: cell('S', 'D1'),
    inputs: [
      { cell: cell('S', 'A1'), value: 3 },
      { cell: cell('S', 'A2'), value: 'abc' },
      { cell: cell('S', 'A3'), value: 1 },
    ],
    expected: { kind: 'observed', value: num(10) },
    actual: num(12),
  });
  const v = view(rule(spec), result, binding);

  it('gives a string for every before row', () => {
    for (const row of v.compare.before.rows) expect(typeof row.value).toBe('string');
  });

  it('writes the numbers, the text and the yes or no of the load values', () => {
    expect(v.compare.before.rows).toEqual([
      { label: 'S!A1', value: '1.00' },
      { label: 'S!A2', value: 'abc' },
      { label: 'S!A3', value: 'TRUE' },
    ]);
  });
});

describe('Finding 2: a nonzero gap is never written as a zero Off_By (Requirement 11.8, design step 4)', () => {
  const spec: RuleSpec = {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: cell('Tracker', 'M21'),
    base: { cell: cell('Tracker', 'B19') },
    refund: cell('Tracker', 'B20'),
    rebooking: cell('Tracker', 'B21'),
    money: true,
  };
  const result = broken({
    cell: cell('Tracker', 'M21'),
    inputs: [{ cell: cell('Tracker', 'B19'), value: 1 }],
    expected: { kind: 'observed', value: num(100.004) },
    actual: num(100.006),
  });
  const v = view(rule(spec), result, undefined);

  it('writes the two figures and the gap in full when the gap reads $0.00', () => {
    expect(v.expected).toBe('$100.004');
    expect(v.actual).toBe('$100.006');
    expect(v.offBy).not.toBe('$0.00');
    expect(Number(v.offBy?.replace('$', ''))).toBeCloseTo(0.002, 9);
  });

  it('writes the same full figures in the compare rows', () => {
    expect(v.compare.before.watched?.value).toBe('$100.004');
    expect(v.compare.after.watched?.value).toBe('$100.006');
  });
});
