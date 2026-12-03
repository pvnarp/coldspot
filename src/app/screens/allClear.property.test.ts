/**
 * Feature: guided-check-ui, Property 18: All clear if and only if every Rule holds
 * Validates: Requirements 14.1, 14.5, 14.7
 *
 * Generator: lists of statuses, including "not checked yet" (null) and the empty list, with
 * Scenarios_Tried from 0 to 2,000. Oracle: a one-line predicate and a string builder written below,
 * with their own thousands grouping. Tested on `screenFor` and on the `allClearProps` builder and
 * the text functions of `AllClear`, with no DOM. Shrinks to the shortest status list.
 *
 * Limit: `screenFor` is given a loaded workbook with formula cells and the Overview view, so only
 * rows 9 and 10 can answer. The rendered Overview is covered by `AllClear.test.tsx`.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleStatus } from '../../rules/types';
import type { TestableCount } from '../../rules/view/testableCount';
import { INITIAL_NAV, screenFor } from '../guided/navState';
import type { NavState } from '../guided/navState';
import { entryOf, rulesWith, STATUSES } from '../../testing/arbRulesState';
import { loadedWith, workWith } from '../../testing/arbWorkbookState';
import { allClearProps, allClearSummary, allClearUnreachable, isAllClear } from './AllClear';

const NAV: NavState = { ...INITIAL_NAV, view: { step: 3, view: 'overview' } };
const WORK = workWith({ phase: 'ready', current: loadedWith([3]) });

interface Item {
  status: RuleStatus | null;
  tried: number;
}

const arbItems: fc.Arbitrary<Item[]> = fc.array(
  fc.record({
    status: fc.option(fc.constantFrom(...STATUSES), { nil: null }),
    tried: fc.integer({ min: 0, max: 2000 }),
  }),
  { minLength: 0, maxLength: 6 },
);

function entries(items: readonly Item[]): RuleEntry[] {
  return items.map((item, i) => {
    const base = entryOf(i + 1, item.status);
    return base.result === null ? base : { ...base, result: { ...base.result, scenariosTried: item.tried } };
  });
}

// Oracle: one line.
const allHold = (items: readonly Item[]): boolean => items.length > 0 && items.every((i) => i.status === 'holds');

const group = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const oracleText = (scenarios: number, rules: number): string =>
  `${group(scenarios)} ${scenarios === 1 ? 'scenario' : 'scenarios'} across ${group(rules)} ${rules === 1 ? 'rule' : 'rules'}. This is a test of those scenarios, not a proof.`;

const COUNTS: TestableCount = { total: { t: 2, n: 3 }, sheets: [{ name: 'Sheet1', hidden: false, pair: { t: 2, n: 3 } }] };

describe('Property 18: All clear if and only if every Rule holds', () => {
  it('screenFor gives all_clear exactly when the list is not empty and every status is Holds', () => {
    fc.assert(
      fc.property(arbItems, (items) => {
        const rules = rulesWith(items.map((i) => i.status));
        const screen = screenFor(WORK, rules, NAV);
        expect(screen === 'all_clear').toBe(allHold(items));
        expect(screen === 'all_clear' || screen === 'overview').toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('the props builder answers null exactly when the state must not show, and agrees with screenFor', () => {
    fc.assert(
      fc.property(arbItems, (items) => {
        const list = entries(items);
        expect(isAllClear(list)).toBe(allHold(items));
        expect(allClearProps(list, COUNTS) !== null).toBe(allHold(items));
      }),
      { numRuns: 200 },
    );
  });

  it('shows N as the sum of Scenarios_Tried with thousands separators and the singular for 1', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 2000 }), { minLength: 1, maxLength: 6 }), (tried) => {
        const list = entries(tried.map((t) => ({ status: 'holds' as const, tried: t })));
        const data = allClearProps(list, COUNTS);
        expect(data).not.toBeNull();
        if (data === null) return;
        const sum = tried.reduce((a, b) => a + b, 0);
        expect(data.scenarios).toBe(sum);
        expect(data.rules).toBe(tried.length);
        expect(allClearSummary(data)).toBe(oracleText(sum, tried.length));
      }),
      { numRuns: 200 },
    );
  });

  it('writes the unreachable line only when n - t is above 0, singular for one cell', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), (unreachable) => {
        const text = allClearUnreachable({ scenarios: 1, rules: 1, unreachable });
        if (unreachable === 0) expect(text).toBeNull();
        else expect(text).toBe(`${group(unreachable)} ${unreachable === 1 ? 'formula cell' : 'formula cells'} can't be tested, so no rule can check them.`);
      }),
      { numRuns: 100 },
    );
  });

  it('pins the edges: no rules, one rule with 1 scenario, 2,001 scenarios', () => {
    expect(screenFor(WORK, rulesWith([]), NAV)).toBe('overview');
    expect(allClearSummary({ scenarios: 1, rules: 1, unreachable: 0 })).toBe(oracleText(1, 1));
    expect(allClearSummary({ scenarios: 2001, rules: 2, unreachable: 0 })).toBe(oracleText(2001, 2));
  });
});
