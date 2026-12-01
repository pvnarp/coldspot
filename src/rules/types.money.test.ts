import { describe, expect, it } from 'vitest';
import { isPlainData } from '../model/isPlainData';
import type { RuleSpec } from './types';

// Task 1.1 (guided-check-ui, spec 2 task 1.2): the optional `money` field exists on the
// `offsettingPair` and `totals` variants of RuleSpec and on no other variant. The compile-time
// checks run under `npm run typecheck`; the runtime checks run under `npm test`.

const watched = { sheet: 'Sheet1', address: 'E12' };

type OffsettingSpec = Extract<RuleSpec, { pattern: 'offsettingPair' }>;
type TotalsSpec = Extract<RuleSpec, { kind: 'totals' }>;

const offsettingBase: Omit<OffsettingSpec, 'money'> = {
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched,
  base: { cell: { sheet: 'Sheet1', address: 'B2' } },
  refund: { sheet: 'Sheet1', address: 'C2' },
  rebooking: { sheet: 'Sheet1', address: 'D2' },
};

const totalsBase: Omit<TotalsSpec, 'money'> = {
  kind: 'totals',
  total: watched,
  rows: [{ sheet: 'Sheet1', range: 'E2:E11' }],
  inputs: [{ target: { sheet: 'Sheet1', range: 'B2' } }],
};

const offsetting = (money: true): RuleSpec => ({ ...offsettingBase, money });
const totals = (money: true): RuleSpec => ({ ...totalsBase, money });

describe('the money field of RuleSpec', () => {
  it('compiles on an offsettingPair spec with and without it', () => {
    const withField: RuleSpec = { ...offsettingBase, money: true };
    const withFalse: RuleSpec = { ...offsettingBase, money: false };
    const without: RuleSpec = { ...offsettingBase };
    expect([withField, withFalse, without]).toHaveLength(3);
    expect('money' in without).toBe(false);
  });

  it('compiles on a totals spec with and without it', () => {
    const withField: RuleSpec = { ...totalsBase, money: true };
    const withFalse: RuleSpec = { ...totalsBase, money: false };
    const without: RuleSpec = { ...totalsBase };
    expect([withField, withFalse, without]).toHaveLength(3);
    expect('money' in without).toBe(false);
  });

  it('does not compile on a direction spec', () => {
    // @ts-expect-error money is not a field of the direction variant
    const spec: RuleSpec = { kind: 'direction', input: { cell: watched }, watched, money: true };
    expect(spec.kind).toBe('direction');
  });

  it('does not compile on a bounds spec', () => {
    const spec: RuleSpec = {
      kind: 'bounds',
      watched,
      lower: 0,
      upper: 1,
      inputs: [{ target: { sheet: 'Sheet1', range: 'B2' } }],
      // @ts-expect-error money is not a field of the bounds variant
      money: true,
    };
    expect(spec.kind).toBe('bounds');
  });

  it('does not compile on a resort spec', () => {
    const spec: RuleSpec = {
      kind: 'unchanged',
      pattern: 'resort',
      watched,
      sortBlock: { sheet: 'Sheet1', range: 'A2:C20' },
      // @ts-expect-error money is not a field of the resort variant
      money: true,
    };
    expect(spec.kind).toBe('unchanged');
  });

  it('keeps a spec with money true plain data', () => {
    expect(isPlainData(offsetting(true))).toBe(true);
    expect(isPlainData(totals(true))).toBe(true);
  });
});
