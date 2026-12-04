import { describe, expect, it } from 'vitest';
import { noNumberFormats } from '../number/source';
import type { BrokenDetail, ResolvedBinding, Rule, RuleResult, RuleSpec } from '../types';
import { detailView } from './detailView';

// Task 16.5 and 16.7 (Requirement 13, criterion 5; PR #87 Codex finding 3). The load-scenario output
// of the Watched_Cell fills the before side of a Bounds or Totals result. Without it the before side
// holds no value for the cell, as `detailView.test.ts` still pins. Limit: pure values, no engine.

const cell = (sheet: string, address: string): { sheet: string; address: string } => ({ sheet, address });
const probe = { min: 0, max: 10, resolution: 1 };
const rule = (spec: RuleSpec): Rule => ({ id: 1, revision: 0, spec });
const broken = (detail: BrokenDetail): RuleResult => ({ ruleId: 1, revision: 0, status: 'broken', scenariosTried: 5, broken: detail });

const BOUNDS = rule({ kind: 'bounds', watched: cell('S', 'B1'), lower: 1, upper: 5, inputs: [{ target: { sheet: 'S', range: 'A1' }, probe }] });
const BOUNDS_BINDING: ResolvedBinding = {
  kind: 'bounds',
  watched: cell('S', 'B1'),
  lower: 1,
  upper: 5,
  inputs: [{ cell: cell('S', 'A1'), load: 2, probe }],
};
const BOUNDS_RESULT = broken({
  cell: cell('S', 'B1'),
  inputs: [{ cell: cell('S', 'A1'), value: 9 }],
  expected: { kind: 'between', lower: 1, upper: 5 },
  actual: { kind: 'number', value: 7.5 },
});

const TOTALS = rule({
  kind: 'totals',
  total: cell('S', 'B9'),
  rows: [{ sheet: 'S', range: 'B1:B2' }],
  inputs: [{ target: { sheet: 'S', range: 'A1' }, probe }],
  money: true,
});
const TOTALS_BINDING: ResolvedBinding = {
  kind: 'totals',
  total: cell('S', 'B9'),
  rows: [cell('S', 'B1'), cell('S', 'B2')],
  inputs: [{ cell: cell('S', 'A1'), load: 1, probe }],
};
const TOTALS_RESULT = broken({
  cell: cell('S', 'B9'),
  inputs: [{ cell: cell('S', 'A1'), value: 3 }],
  expected: { kind: 'sum', value: 10 },
  actual: { kind: 'number', value: 12 },
});

describe('detailView with the load-scenario output', () => {
  it('Bounds: the before side holds the Watched_Cell output at load', () => {
    const v = detailView(BOUNDS, BOUNDS_RESULT, BOUNDS_BINDING, noNumberFormats, { kind: 'number', value: 3 });
    expect(v?.compare.before.watched).toEqual({ label: 'S!B1', value: '3.00' });
    expect(v?.compare.before.rows).toEqual([{ label: 'S!A1', value: '2.00' }]);
    expect(v?.compare.after.watched).toEqual({ label: 'S!B1', value: '7.50' });
  });

  it('Totals: the before side holds the Total_Cell output at load, as a Money_Number when flagged', () => {
    const v = detailView(TOTALS, TOTALS_RESULT, TOTALS_BINDING, noNumberFormats, { kind: 'number', value: 10 });
    expect(v?.compare.before.watched).toEqual({ label: 'S!B9', value: '$10.00' });
  });

  it('writes a non-number load output as spec 2 writes it', () => {
    const v = detailView(BOUNDS, BOUNDS_RESULT, BOUNDS_BINDING, noNumberFormats, { kind: 'empty' });
    expect(v?.compare.before.watched?.label).toBe('S!B1');
    expect(v?.compare.before.watched?.value).not.toBe('');
  });

  it('leaves the before value out when no load output is given, and ignores it for other kinds', () => {
    expect(detailView(BOUNDS, BOUNDS_RESULT, BOUNDS_BINDING, noNumberFormats)?.compare.before.watched).toBeNull();
    const direction = rule({ kind: 'direction', input: { cell: cell('S', 'A1'), probe }, watched: cell('S', 'B1') });
    const dirBinding: ResolvedBinding = { kind: 'direction', watched: cell('S', 'B1'), input: { cell: cell('S', 'A1'), load: 1, probe } };
    const pair = broken({
      cell: cell('S', 'B1'),
      inputs: [{ cell: cell('S', 'A1'), value: 4 }],
      pair: { from: 3, raised: 4 },
      expected: { kind: 'notBelow', value: 8 },
      actual: { kind: 'number', value: 6 },
    });
    const without = detailView(direction, pair, dirBinding, noNumberFormats);
    const withLoad = detailView(direction, pair, dirBinding, noNumberFormats, { kind: 'number', value: 99 });
    expect(withLoad?.compare).toEqual(without?.compare);
  });
});
