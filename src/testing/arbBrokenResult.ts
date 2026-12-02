import fc from 'fast-check';
import type { ExpectedValue, Observed, Rule, RuleResult, RuleSpec } from '../rules/types';

// Generator of Broken results of each kind of rule, for the Off_By property (spec 3, task 16.2).
// Numbers are doubles that sit close to each other (near the same base) and far apart. A non-numeric
// result has a text actual value, a text Reference, or an expected value of "a number" or
// "not calculable". Plain data only.

export type BrokenKind = 'unchanged' | 'direction' | 'bounds' | 'totals';

export interface BrokenCase {
  kind: BrokenKind;
  rule: Rule;
  result: RuleResult;
  /** True when the result has numeric values for its kind, so an Off_By exists. */
  numeric: boolean;
}

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'S', address });
const probe = { min: 0, max: 10, resolution: 1 };

const SPECS: Record<BrokenKind, RuleSpec> = {
  unchanged: { kind: 'unchanged', pattern: 'resort', watched: cell('B1'), sortBlock: { sheet: 'S', range: 'A1:A3' } },
  direction: { kind: 'direction', input: { cell: cell('A1'), probe }, watched: cell('B1') },
  bounds: { kind: 'bounds', watched: cell('B1'), lower: 0, upper: 1, inputs: [{ target: { sheet: 'S', range: 'A1' }, probe }] },
  totals: {
    kind: 'totals',
    total: cell('B9'),
    rows: [{ sheet: 'S', range: 'B1:B8' }],
    inputs: [{ target: { sheet: 'S', range: 'A1' }, probe }],
  },
};

const arbFar: fc.Arbitrary<number> = fc.double({ min: -1e9, max: 1e9, noNaN: true, noDefaultInfinity: true });

/** A pair of doubles, either far apart or within a few units in the last places of each other. */
const arbPair: fc.Arbitrary<[number, number]> = fc.oneof(
  fc.tuple(arbFar, arbFar),
  fc.tuple(fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }), fc.integer({ min: -3, max: 3 })).map(
    ([base, steps]): [number, number] => [base, base + steps * Math.max(Math.abs(base), 1) * Number.EPSILON],
  ),
  fc.tuple(arbFar, fc.double({ min: -0.01, max: 0.01, noNaN: true })).map(([base, d]): [number, number] => [base, base + d]),
);

const arbText: fc.Arbitrary<Observed> = fc.oneof(
  fc.string({ maxLength: 5 }).map((value): Observed => ({ kind: 'text', value })),
  fc.boolean().map((value): Observed => ({ kind: 'boolean', value })),
  fc.constant<Observed>({ kind: 'empty' }),
  fc.constant<Observed>({ kind: 'error', code: '#DIV/0!' }),
);

const num = (value: number): Observed => ({ kind: 'number', value });

function make(kind: BrokenKind, numeric: boolean, expected: ExpectedValue, actual: Observed, withPair: boolean): BrokenCase {
  const rule: Rule = { id: 1, revision: 0, spec: SPECS[kind] };
  const broken = {
    cell: cell(kind === 'totals' ? 'B9' : 'B1'),
    inputs: [{ cell: cell('A1'), value: 1 }],
    ...(withPair ? { pair: { from: 1, raised: 2 } } : {}),
    expected,
    actual,
  };
  return { kind, rule, numeric, result: { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 5, broken } };
}

const arbNumeric: fc.Arbitrary<BrokenCase> = fc.oneof(
  // Unchanged: Reference and actual value.
  arbPair.map(([ref, actual]) => make('unchanged', true, { kind: 'observed', value: num(ref) }, num(actual), false)),
  // Breaking_Pair: the output at the from value is above the actual value.
  arbPair.map(([a, b]) => make('direction', true, { kind: 'notBelow', value: Math.max(a, b) }, num(Math.min(a, b)), true)),
  // Bounds: the actual value is outside the bounds on one side.
  fc
    .tuple(arbFar, fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }), fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }), fc.boolean())
    .map(([lower, width, out, below]) => {
      const upper = lower + width;
      return make('bounds', true, { kind: 'between', lower, upper }, num(below ? lower - out - 1 : upper + out + 1), false);
    }),
  // Totals: the Total_Cell and the sum of the rows.
  arbPair.map(([total, sum]) => make('totals', true, { kind: 'sum', value: sum }, num(total), false)),
);

const arbNonNumeric: fc.Arbitrary<BrokenCase> = fc.oneof(
  arbText.map((actual) => make('unchanged', false, { kind: 'observed', value: num(1) }, actual, false)),
  arbText.map((reference) => make('unchanged', false, { kind: 'observed', value: reference }, num(1), false)),
  arbText.map((actual) => make('direction', false, { kind: 'aNumber' }, actual, false)),
  arbText.map((actual) => make('bounds', false, { kind: 'between', lower: 0, upper: 1 }, actual, false)),
  arbText.map((got) => make('totals', false, { kind: 'notCalculable', cell: cell('B2'), got }, num(3), false)),
);

export const arbBrokenResult: fc.Arbitrary<BrokenCase> = fc.oneof(
  { weight: 3, arbitrary: arbNumeric },
  { weight: 1, arbitrary: arbNonNumeric },
);
