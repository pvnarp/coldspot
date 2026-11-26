/**
 * Feature: rules-check, Property 26: Rule order and other rules do not matter
 * Validates: Requirements 6.3, 6.9, 19.2
 *
 * Generator: a list of 1 to 6 rules (`arbRule`, with the first rule's workbook as the workbook of
 * the Check and that rule's spec added again at the end, so some rules bind and the rest may end
 * Not_Run), a sheet function over the request slots (`arbSheetFunction`), a probe budget of 0 to 30
 * and a narrowing cap of 0 to 30. A second list is a random permutation of a random non-empty
 * subset of the first (`fc.shuffledSubarray`), drawn from the final list, so the repeated rule can be
 * picked (PR #64 review round 1, should fix 1). Rule ids and revisions travel with the rules; each
 * rule has its own revision of 0 to 9.
 *
 * Oracle: run the full list, then the permuted subset, on fresh doubles. The Rule_Result of every
 * rule in the subset must equal its Rule_Result in the full run (a map keyed by rule id). In each
 * run, every rule gets exactly one `ruleStarted` and one `ruleChecked` in list order, whatever the
 * status of the rules before it, so a Not_Run, Can't test or Broken rule never stops the next.
 * Every reported Rule_Result carries its own rule's id and revision, in both runs, so a result
 * copied from another rule with the same spec fails (should fix 1).
 *
 * A second case (PR #64 review round 2, should fix 3): two to four distinct rules that all bind to
 * one workbook, a probe budget of 1 to 30 and number default answers. A pilot of the full list
 * finds each rule's first request with inputs; a row keyed on it answers with a value of its own,
 * so each such rule gets answers that depend on its inputs, in any order. A rule that ends at its
 * Baseline_Run sends no request with inputs and gets only the default answers. The same oracle
 * applies.
 *
 * Limits: answers come from a function in a double port, not the real engine, and the port has no
 * injected rejection or cannot-test run, since a run counter that spans the Check would depend on
 * the order by design. The clock is fixed.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import { arbRule, arbSheetFunction } from '../../testing/arbRules';
import type { SheetFunction, SheetFunctionRow } from '../../testing/fakeScenarioPort';
import { evalSheetFunction, FakeScenarioPort } from '../../testing/fakeScenarioPort';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { Rule, RuleResult, RuleSpec } from '../types';
import { defaultCheckConfig } from '../types';
import type { CheckDeps, CheckEnd, CheckEvent } from './context';
import { runCheck } from './runCheck';

const RUNS = 200;

interface Outcome {
  readonly end: CheckEnd;
  readonly results: Map<number, RuleResult>;
  readonly started: number[];
  readonly checked: number[];
}

async function check(
  rules: readonly Rule[],
  index: CellIndex,
  fn: SheetFunction,
  budget: number,
  cap: number,
): Promise<Outcome> {
  const events: CheckEvent[] = [];
  const deps: CheckDeps = {
    port: new FakeScenarioPort({ fn }),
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
  const end = await runCheck(deps, rules);
  const results = new Map<number, RuleResult>();
  const started: number[] = [];
  const checked: number[] = [];
  for (const e of events) {
    if (e.type === 'ruleStarted') started.push(e.id);
    if (e.type === 'ruleChecked') {
      checked.push(e.id);
      results.set(e.id, e.result);
    }
  }
  return { end, results, started, checked };
}


// Moves a rule built for another generated workbook onto the given sheet names. Every generated
// sheet has the same layout, so the moved rule often binds (PR #64 review round 2, should fix 3).
function moveSpec(spec: RuleSpec, from: readonly string[], to: readonly string[]): RuleSpec {
  const rename = (name: string): string => {
    const i = Math.max(0, from.indexOf(name));
    return to[i % to.length] ?? name;
  };
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value)) {
        out[key] = key === 'sheet' && typeof inner === 'string' ? rename(inner) : walk(inner);
      }
      return out;
    }
    return value;
  };
  return walk(spec) as RuleSpec;
}

// Two to four distinct rules that all bind to the first case's workbook.
const arbBoundRules: fc.Arbitrary<{ index: CellIndex; specs: RuleSpec[] }> = fc
  .tuple(arbRule, fc.array(arbRule, { minLength: 3, maxLength: 6 }))
  .map(([main, others]) => {
    const names = main.model.sheets.map((s) => s.name);
    const specs: RuleSpec[] = [main.spec];
    const seen = new Set<string>([JSON.stringify(main.spec)]);
    for (const o of others) {
      const moved = moveSpec(o.spec, o.model.sheets.map((s) => s.name), names);
      const key = JSON.stringify(moved);
      if (seen.has(key) || !validateBinding(moved, main.index).ok) continue;
      seen.add(key);
      specs.push(moved);
      if (specs.length === 4) break;
    }
    return { index: main.index, specs };
  })
  .filter((c) => c.specs.length >= 2);

const arbNumberAnswers: fc.Arbitrary<CellResult[]> = fc.array(
  fc.integer({ min: -50, max: 50 }).map((value): CellResult => ({ kind: 'value', value })),
  { minLength: 1, maxLength: 3 },
);

// The first request with inputs that each rule sent in a pilot of the full list, by rule id.
async function firstInputRequests(
  rules: readonly Rule[],
  index: CellIndex,
  fn: SheetFunction,
  budget: number,
  cap: number,
): Promise<Map<number, ScenarioRequest>> {
  const port = new FakeScenarioPort({ fn });
  let running = 0;
  const first = new Map<number, ScenarioRequest>();
  const deps: CheckDeps = {
    port: {
      run: (request) => {
        if (request.inputs.length > 0 && !first.has(running)) first.set(running, structuredClone(request));
        return port.run(request);
      },
    },
    index,
    config: { ...defaultCheckConfig, probeBudget: budget, narrowingCap: cap },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: (e) => {
      if (e.type === 'ruleStarted') running = e.id;
    },
    checkId: 1,
  };
  await runCheck(deps, rules);
  return first;
}

describe('Property 26: Rule order and other rules do not matter', () => {
  it('each rule gets the same Rule_Result in any order and beside any other rules', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc
          .array(arbRule, { minLength: 1, maxLength: 6 })
          .chain((cases) => {
            // The final list has the repeated spec at the end, so picks are drawn over all of it
            // (PR #64 review round 1, should fix 1).
            const length = cases.length + 1;
            return fc.tuple(
              fc.constant(cases),
              fc.shuffledSubarray(
                Array.from({ length }, (_, i) => i),
                { minLength: 1 },
              ),
              fc.array(fc.integer({ min: 0, max: 9 }), { minLength: length, maxLength: length }),
            );
          }),
        arbSheetFunction,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ([cases, picks, revisions], fn, budget, cap) => {
          const first = cases[0];
          if (first === undefined) throw new Error('no rule case');
          const specs = [...cases.map((c) => c.spec), first.spec];
          const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: revisions[i] ?? 0, spec }));
          const picked: Rule[] = [];
          for (const i of picks) {
            const rule = rules[i];
            if (rule !== undefined) picked.push(rule);
          }

          const full = await check(rules, first.index, fn, budget, cap);
          const part = await check(picked, first.index, fn, budget, cap);

          // No rule stops the next: every rule is started and checked, in list order.
          expect(full.end).toBe('finished');
          expect(part.end).toBe('finished');
          expect(full.started).toEqual(rules.map((r) => r.id));
          expect(full.checked).toEqual(rules.map((r) => r.id));
          expect(part.started).toEqual(picked.map((r) => r.id));
          expect(part.checked).toEqual(picked.map((r) => r.id));

          // Same result per rule, whatever the order and the other rules.
          for (const rule of picked) {
            expect(part.results.get(rule.id)).toEqual(full.results.get(rule.id));
          }

          // Each result is its own rule's, by id and revision, in both runs (should fix 1).
          for (const [run, list] of [[full, rules], [part, picked]] as const) {
            for (const rule of list) {
              const result = run.results.get(rule.id);
              expect(result?.ruleId).toBe(rule.id);
              expect(result?.revision).toBe(rule.revision);
            }
          }
        },
      ),
      { numRuns: RUNS },
    );
  });
  // PR #64 review round 2, should fix 3: distinct bound rules on one workbook, each with answers
  // keyed on the inputs of a request it really sends.
  it('each of several distinct bound rules keeps its result in any order, with input-keyed answers', async () => {
    let keyed = 0;
    await fc.assert(
      fc.asyncProperty(
        arbBoundRules.chain(({ index, specs }) =>
          fc.tuple(
            fc.constant(index),
            fc.constant(specs),
            fc.shuffledSubarray(
              specs.map((_, i) => i),
              { minLength: 1 },
            ),
          ),
        ),
        arbNumberAnswers,
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ([index, specs, picks], otherwise, budget, cap) => {
          const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: i, spec }));
          const fallback: SheetFunction = { rows: [], otherwise };
          const first = await firstInputRequests(rules, index, fallback, budget, cap);
          // A rule that ends at its Baseline_Run (no inputs) sends no request with inputs.
          if (first.size > 0) keyed += 1;
          // A row for each rule, keyed on that request, with answers of its own. Requests before a
          // rule's first request with inputs have none, so its row always matches in any order.
          const rows: SheetFunctionRow[] = rules.flatMap((rule): SheetFunctionRow[] => {
            const request = first.get(rule.id);
            if (request === undefined) return [];
            const then = otherwise.map((a): CellResult => ({
              kind: 'value',
              value: (a.kind === 'value' && typeof a.value === 'number' ? a.value : 0) + 1000 * rule.id,
            }));
            return [{ when: request.inputs, then }];
          });
          const fn: SheetFunction = { rows, otherwise };
          for (const request of first.values()) {
            expect(JSON.stringify(evalSheetFunction(fn, request))).not.toBe(JSON.stringify(evalSheetFunction(fallback, request)));
          }
          const picked = picks.flatMap((i) => (rules[i] === undefined ? [] : [rules[i]]));

          const full = await check(rules, index, fn, budget, cap);
          const part = await check(picked, index, fn, budget, cap);
          expect(full.end).toBe('finished');
          expect(part.end).toBe('finished');
          expect(full.checked).toEqual(rules.map((r) => r.id));
          expect(part.checked).toEqual(picked.map((r) => r.id));
          for (const rule of picked) {
            expect(part.results.get(rule.id)).toEqual(full.results.get(rule.id));
          }
          for (const [run, list] of [[full, rules], [part, picked]] as const) {
            for (const rule of list) {
              expect(run.results.get(rule.id)?.ruleId).toBe(rule.id);
              expect(run.results.get(rule.id)?.revision).toBe(rule.revision);
            }
          }
        },
      ),
      { numRuns: RUNS },
    );
    // Some case had a rule with input-keyed answers; the measured rate is in the PR #64 round 2
    // notes.
    expect(keyed).toBeGreaterThan(0);
  });
});
