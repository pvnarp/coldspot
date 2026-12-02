import { describe, expect, it } from 'vitest';
import type { RuleSpec } from '../../rules/types';
import { keepListEntries } from './templates';

// PR #91 fix round 1, finding 1. Limit: pure unit tests from literal specs; the card round trip is
// in `screens/SayScreen.change.test.tsx`.

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'S', address });
const range = (r: string): { sheet: string; range: string } => ({ sheet: 'S', range: r });

const BOUNDS: RuleSpec = {
  kind: 'bounds',
  watched: cell('E1'),
  lower: 0,
  upper: 9,
  inputs: [{ target: range('A1') }, { target: range('A2'), probe: { min: 0, max: 1, resolution: 1 } }],
};
const TOTALS: RuleSpec = {
  kind: 'totals',
  total: cell('E1'),
  rows: [range('A1:A2'), range('A3')],
  inputs: [{ target: range('B1') }, { target: range('B2') }],
};

describe('keepListEntries', () => {
  it('puts back the entries after the first of a Bounds rule', () => {
    const built: RuleSpec = { ...BOUNDS, upper: 5, inputs: [{ target: range('C1') }] };
    expect(keepListEntries(BOUNDS, built)).toEqual({ ...built, inputs: [{ target: range('C1') }, ...(BOUNDS.kind === 'bounds' ? BOUNDS.inputs.slice(1) : [])] });
  });

  it('puts back the later rows and inputs of a Totals rule', () => {
    const built: RuleSpec = { ...TOTALS, rows: [range('A1:A9')], inputs: [{ target: range('B9') }] };
    const got = keepListEntries(TOTALS, built);
    expect(got.kind === 'totals' ? got.rows : []).toEqual([range('A1:A9'), range('A3')]);
    expect(got.kind === 'totals' ? got.inputs : []).toEqual([{ target: range('B9') }, { target: range('B2') }]);
  });

  it('adds nothing to a one-entry rule, and returns another kind as built', () => {
    const one: RuleSpec = { ...BOUNDS, inputs: [{ target: range('A1') }] };
    expect(keepListEntries(one, one)).toEqual(one);
    const direction: RuleSpec = { kind: 'direction', input: { cell: cell('A1') }, watched: cell('E1') };
    expect(keepListEntries(BOUNDS, direction)).toBe(direction);
  });
});
