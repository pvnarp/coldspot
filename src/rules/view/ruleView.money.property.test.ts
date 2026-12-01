/**
 * Feature: guided-check-ui, Property 3: Unflagged rules are written as spec 2 writes them
 * Validates: Requirements 11.3, 11.5, 11.6, 11.7
 *
 * Generator: numbers (doubles, integers, figures of Requirement 11), number format codes from
 * spec 2's grammar plus near misses, observed values of every kind, input slots of every kind,
 * rules of every kind, and `money` true, false and absent on the two variants that have the field.
 * Each case builds a Broken Rule_Result that holds the figure in the expected value, the actual
 * value and an input, and reads the text from `buildRuleView`.
 *
 * Oracle: for a rule that is not flagged, spec 2's `displayNumber` and `displayValue` (the code
 * the sub-task names as the unflagged oracle). For a flagged rule, a dispatch table written here:
 * a supported format code gives spec 2's `displayNumber`, any other number gives a Money_Number
 * from a bigint reference written here, and text, booleans, "empty" and error codes read as
 * `displayValue` reads them. The Scenarios_Tried count reads the same whatever the flag.
 *
 * Limits: the unflagged side compares `buildRuleView` with spec 2's own functions, so it shows the
 * flag changes nothing there, not that spec 2's functions are right (spec 2 Properties 3 and 4 and
 * the pinned examples do that). The "is this format supported" test of the dispatch table is a
 * regular expression written here from spec 2's grammar.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../../model/findings';
import { displayNumber, displayValue } from '../number/format';
import type { NumberFormatSource } from '../number/source';
import type { Observed, ResolvedCell, Rule, RuleResult, RuleSpec, Slot } from '../types';
import { buildRuleView, holdsSentence, isMoney } from './ruleView';

const RUNS = 300;

// ---- Oracle pieces written in this file ----

const SUPPORTED = /^(\$|"[^";]*")?(#,##0|0)(\.0{1,6})?(%|"[^";]*")?$/;

function isSupported(code: string | undefined): boolean {
  return code !== undefined && code !== '' && code.toLowerCase() !== 'general' && SUPPORTED.test(code);
}

function referenceMoney(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const [mantissa, exponentText] = Math.abs(n).toExponential().split('e');
  const digits = (mantissa as string).replace('.', '');
  const shift = Number(exponentText) - (digits.length - 1) + 2;
  const value = BigInt(digits);
  let cents: bigint;
  if (shift >= 0) {
    cents = value * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    cents = value / divisor + ((value % divisor) * 2n >= divisor ? 1n : 0n);
  }
  const dollars = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rest = (cents % 100n).toString().padStart(2, '0');
  return `${n < 0 && cents !== 0n ? '-' : ''}$${dollars}.${rest}`;
}

/** The flagged-side dispatch table for a number. */
function flaggedNumber(n: number, code: string | undefined): string {
  return isSupported(code) ? displayNumber(n, code) : referenceMoney(n);
}

function oracleNumber(n: number, code: string | undefined, flagged: boolean): string {
  return flagged ? flaggedNumber(n, code) : displayNumber(n, code);
}

function oracleValue(o: Observed, code: string | undefined, flagged: boolean): string {
  if (o.kind === 'number') return oracleNumber(o.value, code, flagged);
  return displayValue(o, code);
}

function oracleSlot(s: Slot, code: string | undefined, flagged: boolean): string {
  if (typeof s === 'number') return oracleNumber(s, code, flagged);
  if (typeof s === 'boolean') return s ? 'TRUE' : 'FALSE';
  return s;
}

// ---- Generators ----

const arbNumber: fc.Arbitrary<number> = fc.oneof(
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.double({ min: -1e7, max: 1e7, noNaN: true, noDefaultInfinity: true }),
  fc.integer({ min: -20_000_000, max: 20_000_000 }),
  fc.constantFrom(
    6701.925706, 10052.888559, 3350.962853, 10000000, 5000000, -5000000, 9000, 0.12, 9000.12, 8750,
    300, 9300, 8999.88, 0.00067019, 0.005, 1.005, -0.004, 0, -0,
  ),
);

const FORMAT_CODES: (string | undefined)[] = [
  undefined,
  '',
  'General',
  'GENERAL',
  '0',
  '0.00',
  '0.000000',
  '#,##0',
  '#,##0.00',
  '$#,##0.00',
  '$0.0',
  '0%',
  '0.0%',
  '"USD "0.00',
  '#,##0"kr"',
  // Near misses: not in spec 2's grammar, so they are not supported formats.
  '0.0000000',
  '#,##0.',
  '0.00;-0.00',
  '[Red]0',
  'yyyy-mm-dd',
  '$ 0.00',
  '0,0',
  '#.##',
  '@',
];

const arbCode: fc.Arbitrary<string | undefined> = fc.constantFrom(...FORMAT_CODES);

const ERROR_CODES: ErrorCode[] = ['#DIV/0!', '#N/A', '#VALUE!', '#REF!', '#NAME?', '#NUM!'];

const arbObserved: fc.Arbitrary<Observed> = fc.oneof(
  arbNumber.map((value): Observed => ({ kind: 'number', value })),
  fc.string({ maxLength: 8 }).map((value): Observed => ({ kind: 'text', value })),
  fc.boolean().map((value): Observed => ({ kind: 'boolean', value })),
  fc.constant<Observed>({ kind: 'empty' }),
  fc.constantFrom(...ERROR_CODES).map((code): Observed => ({ kind: 'error', code })),
);

const arbSlot: fc.Arbitrary<Slot> = fc.oneof(
  arbNumber,
  fc.string({ maxLength: 8 }),
  fc.boolean(),
);

type Money = boolean | undefined;
const arbMoneyValue: fc.Arbitrary<Money> = fc.constantFrom<Money>(true, false, undefined);

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const resolved = (address: string): ResolvedCell => ({ sheet: 'Sheet1', address });

function withMoney<T extends object>(spec: T, money: Money): T {
  return money === undefined ? spec : { ...spec, money };
}

const arbSpec: fc.Arbitrary<RuleSpec> = fc
  .tuple(fc.constantFrom('resort', 'offsetting', 'direction', 'bounds', 'totals'), arbMoneyValue)
  .map(([kind, money]): RuleSpec => {
    switch (kind) {
      case 'resort':
        return {
          kind: 'unchanged',
          pattern: 'resort',
          watched: cell('E12'),
          sortBlock: { sheet: 'Sheet1', range: 'A2:C20' },
        };
      case 'offsetting':
        return withMoney(
          {
            kind: 'unchanged',
            pattern: 'offsettingPair',
            watched: cell('E12'),
            base: { cell: cell('B2') },
            refund: cell('C2'),
            rebooking: cell('D2'),
          },
          money,
        ) as RuleSpec;
      case 'direction':
        return { kind: 'direction', input: { cell: cell('B2') }, watched: cell('E12') };
      case 'bounds':
        return {
          kind: 'bounds',
          watched: cell('E12'),
          lower: 0,
          upper: 1,
          inputs: [{ target: { sheet: 'Sheet1', range: 'B2' } }],
        };
      default:
        return withMoney(
          {
            kind: 'totals',
            total: cell('E12'),
            rows: [{ sheet: 'Sheet1', range: 'E2:E11' }],
            inputs: [{ target: { sheet: 'Sheet1', range: 'B2' } }],
          },
          money,
        ) as RuleSpec;
    }
  });

/** The flag as a dispatch table written here, not through `isMoney`. */
function flaggedOracle(spec: RuleSpec): boolean {
  if (spec.kind === 'unchanged' && spec.pattern === 'offsettingPair') return spec.money === true;
  if (spec.kind === 'totals') return spec.money === true;
  return false;
}

describe('Feature: guided-check-ui, Property 3: Unflagged rules are written as spec 2 writes them', () => {
  it('writes the expected, actual and input figures as the dispatch table says', () => {
    fc.assert(
      fc.property(
        arbSpec,
        arbObserved,
        arbObserved,
        arbSlot,
        arbCode,
        arbCode,
        (spec, expectedValue, actual, slot, watchedCode, inputCode) => {
          const fmt: NumberFormatSource = {
            formatOf: (_sheet, address) => (address === 'E12' ? watchedCode : inputCode),
          };
          const rule: Rule = { id: 1, revision: 0, spec };
          const result: RuleResult = {
            ruleId: 1,
            revision: 0,
            status: 'broken',
            scenariosTried: 5,
            broken: {
              cell: resolved('E12'),
              inputs: [{ cell: resolved('B2'), value: slot }],
              expected: { kind: 'observed', value: expectedValue },
              actual,
            },
          };
          const flagged = flaggedOracle(spec);
          expect(isMoney(spec)).toBe(flagged);
          const view = buildRuleView(rule, result, undefined, [], fmt).broken;
          expect(view?.expected).toBe(oracleValue(expectedValue, watchedCode, flagged));
          expect(view?.actual).toBe(oracleValue(actual, watchedCode, flagged));
          expect(view?.inputs).toEqual([`Sheet1!B2 set to ${oracleSlot(slot, inputCode, flagged)}`]);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('writes the sum and the not-below figure by the same table', () => {
    fc.assert(
      fc.property(arbSpec, arbNumber, arbNumber, arbCode, (spec, a, b, code) => {
        const fmt: NumberFormatSource = { formatOf: () => code };
        const rule: Rule = { id: 1, revision: 0, spec };
        const flagged = flaggedOracle(spec);
        const make = (expected: NonNullable<RuleResult['broken']>['expected']): string | undefined =>
          buildRuleView(
            rule,
            {
              ruleId: 1,
              revision: 0,
              status: 'broken',
              scenariosTried: 1,
              broken: { cell: resolved('E12'), inputs: [], expected, actual: { kind: 'empty' } },
            },
            undefined,
            [],
            fmt,
          ).broken?.expected;
        expect(make({ kind: 'sum', value: a })).toBe(oracleNumber(a, code, flagged));
        expect(make({ kind: 'notBelow', value: a })).toBe(`not below ${oracleNumber(a, code, flagged)}`);
        expect(make({ kind: 'between', lower: a, upper: b })).toBe(
          `between ${oracleNumber(a, code, flagged)} and ${oracleNumber(b, code, flagged)}`,
        );
        expect(make({ kind: 'aNumber' })).toBe('a number');
      }),
      { numRuns: RUNS },
    );
  });

  it('writes the Scenarios_Tried count the same whatever the flag', () => {
    fc.assert(
      fc.property(arbSpec, fc.integer({ min: 0, max: 5_000_000 }), (spec, n) => {
        const rule: Rule = { id: 1, revision: 0, spec };
        const holds: RuleResult = { ruleId: 1, revision: 0, status: 'holds', scenariosTried: n };
        const view = buildRuleView(rule, holds, undefined, [], { formatOf: () => undefined });
        expect(view.summary).toBe(holdsSentence(n));
      }),
      { numRuns: RUNS },
    );
  });

  it('pins 9000, 0.12 and 0.00067019 for a rule that is not flagged', () => {
    const rule: Rule = {
      id: 1,
      revision: 0,
      spec: { kind: 'direction', input: { cell: cell('B2') }, watched: cell('E12') },
    };
    const result = (n: number): RuleResult => ({
      ruleId: 1,
      revision: 0,
      status: 'broken',
      scenariosTried: 1,
      broken: {
        cell: resolved('E12'),
        inputs: [],
        expected: { kind: 'aNumber' },
        actual: { kind: 'number', value: n },
      },
    });
    const fmt: NumberFormatSource = { formatOf: () => undefined };
    expect(buildRuleView(rule, result(9000), undefined, [], fmt).broken?.actual).toBe('9,000.00');
    expect(buildRuleView(rule, result(0.12), undefined, [], fmt).broken?.actual).toBe('0.12');
    expect(buildRuleView(rule, result(0.00067019), undefined, [], fmt).broken?.actual).toBe('0.00067');
  });
});
