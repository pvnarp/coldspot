/**
 * Feature: guided-check-ui, Property 5: How numbers are written never changes a Check
 * Validates: Requirements 11.4, 11.15
 *
 * Generator: `arbRule` and `arbSheetFunction` from spec 2, with `money` drawn from true, false and
 * absent on `offsettingPair` and `totals` rules only (every other kind gets no `money` key), a
 * probe budget of 0 to 30 and a narrowing cap of 0 to 30, run through spec 2's `FakeScenarioPort`.
 * One to three rules are checked together, all against the first rule's workbook, so some of the
 * rest may end Not_Run.
 *
 * Oracle: the same Check with the `money` key stripped from every spec. The statuses,
 * Scenarios_Tried, Breaking_Inputs and Observed values of every Rule_Result, and the ordered
 * request log, must be equal. This extends spec 2 Property 5.
 *
 * Limits: answers come from a function in a double port, not the real engine, so this shows that
 * the flag is not read by the check path for those answers. It does not show how the figures are
 * written; Property 3 does.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbRule, arbSheetFunction } from '../../testing/arbRules';
import type { RuleCase } from '../../testing/arbRules';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import type { CellIndex } from '../cellIndex';
import type { ScenarioRequest } from '../../model/results';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleSpec } from '../types';
import type { CheckDeps, CheckEvent } from './context';
import { runCheck } from './runCheck';

const RUNS = 200;

type Flag = true | false | undefined;

/** The spec with `money` set on the two variants that have the field, and untouched elsewhere. */
function withFlag(spec: RuleSpec, flag: Flag): RuleSpec {
  const hasField =
    (spec.kind === 'unchanged' && spec.pattern === 'offsettingPair') || spec.kind === 'totals';
  if (!hasField) return spec;
  const { money, ...rest } = spec as RuleSpec & { money?: boolean };
  void money;
  return (flag === undefined ? rest : { ...rest, money: flag }) as RuleSpec;
}

interface Run {
  end: string;
  events: CheckEvent[];
  log: ScenarioRequest[];
}

async function runWith(
  specs: readonly RuleSpec[],
  index: CellIndex,
  fn: SheetFunction,
  budget: number,
  cap: number,
): Promise<Run> {
  const events: CheckEvent[] = [];
  const port = new FakeScenarioPort({ fn });
  const deps: CheckDeps = {
    port,
    index,
    config: { ...defaultCheckConfig, probeBudget: budget, narrowingCap: cap },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: (e) => events.push(e),
    checkId: 1,
  };
  const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: 0, spec }));
  const end = await runCheck(deps, rules);
  return { end, events, log: port.log };
}

const arbFlag: fc.Arbitrary<Flag> = fc.constantFrom<Flag>(true, false, undefined);

describe('Feature: guided-check-ui, Property 5: How numbers are written never changes a Check', () => {
  it('gives the same results with money true, false or absent as with the key stripped', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbRule, { minLength: 1, maxLength: 3 }),
        fc.array(arbFlag, { minLength: 3, maxLength: 3 }),
        arbSheetFunction,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async (cases: RuleCase[], flags, fn, budget, cap) => {
          const first = cases[0];
          if (first === undefined) throw new Error('no rule case');
          const plain = cases.map((c) => withFlag(c.spec, undefined));
          const flagged = cases.map((c, i) => withFlag(c.spec, flags[i]));
          const oracle = await runWith(plain, first.index, fn, budget, cap);
          const actual = await runWith(flagged, first.index, fn, budget, cap);
          expect(actual.end).toBe(oracle.end);
          expect(actual.events).toEqual(oracle.events);
          expect(actual.log).toEqual(oracle.log);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('gives the same results for every one of the three flag values on one rule', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbSheetFunction,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async (c, fn, budget, cap) => {
          const runs: Run[] = [];
          for (const flag of [undefined, false, true] as const) {
            runs.push(await runWith([withFlag(c.spec, flag)], c.index, fn, budget, cap));
          }
          const [absent, off, on] = runs;
          expect(off).toEqual(absent);
          expect(on).toEqual(absent);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('never adds a money key to a kind that has no such field', () => {
    fc.assert(
      fc.property(arbRule, arbFlag, (c, flag) => {
        const spec = withFlag(c.spec, flag);
        const hasField =
          (spec.kind === 'unchanged' && spec.pattern === 'offsettingPair') || spec.kind === 'totals';
        if (!hasField) expect('money' in spec).toBe(false);
        if (hasField && flag === undefined) expect('money' in spec).toBe(false);
        if (hasField && flag !== undefined) expect((spec as { money?: boolean }).money).toBe(flag);
      }),
      { numRuns: RUNS },
    );
  });
});
