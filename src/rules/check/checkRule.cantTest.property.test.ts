/**
 * Feature: rules-check, Property 23: Can't test sends no probes and lists cells in order
 * Validates: Requirements 9.4, 12.4, 12.5, 12.7, 12.8, 12.9
 *
 * Generator: a rule of every kind and pattern (`arbRule`), a probe budget of 0 to 30, a narrowing
 * cap of 0 to 30, a run number (1 is the Baseline_Run, later numbers are probe or Reference runs),
 * a non-empty choice of which output cells answer cannot-test in that run, and one to three reasons
 * for each such cell, in spec 1's order of reasons (Requirement 9, criterion 2; PR #60 review round
 * 2, should fix 6). The choice is made per output index with no wrap, and is
 * often a single index taken modulo the output count, so any Row_Cell of a Totals rule can be the
 * only marked cell (PR #60 review round 1, should fix 5). Every other run answers with a clean
 * value, so no scenario breaks the rule before the cannot-test result appears. A second property
 * plants a break and answers cannot-test first in a narrowing run after it (should fix 1).
 *
 * Oracle, written here and not taken from the code under test: the port's request log and the
 * outputs of the request at the chosen run. When the chosen run was sent, the rule must be Can't
 * test, nothing may be sent after it, no break may be shown, and the cells must be exactly the
 * masked outputs of that request in output order (Total_Cell or Watched_Cell first, then the
 * Row_Cells in rule order) with the reasons the Cell_Results gave. A cannot-test Baseline_Run means
 * exactly one request was sent. When the chosen run is beyond the runs the rule needs, the rule
 * holds.
 *
 * Limits: answers come from a double port, not the real engine, and the clean answers are chosen
 * from the resolved binding so that nothing breaks. Shrinks to the earliest run and fewest cells.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CannotTestReason } from '../../model/findings';
import type { CellResult, ScenarioRequest } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, ResolvedBinding, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;

/**
 * In the order spec 1 gives for the marks of one cell (Requirement 9, criterion 2), so a sorted
 * list of indexes is a list of reasons in that order (PR #60 review round 2, should fix 6).
 */
const REASONS: readonly CannotTestReason[] = [
  { type: 'unparsable' },
  { type: 'arrayFormula' },
  { type: 'unusableName', name: 'Rate' },
  { type: 'volatile', functions: ['NOW'] },
  { type: 'matchEmptyText' },
  { type: 'oneCellLookup' },
];

/** More than any generated rule has outputs (a Total_Cell and at most 36 Row_Cells). */
const MAX_OUTPUTS = 64;

interface Plan {
  /** The run (counted from 1) that answers cannot-test. */
  readonly run: number;
  /** When set, only this output (modulo the output count) answers cannot-test. */
  readonly single: number | undefined;
  /** Otherwise, one entry per output index, with no wrap. */
  readonly mask: readonly boolean[];
  /** The reason indexes of each output, ascending, so in the order its Cell_Result gives them. */
  readonly reasons: readonly (readonly number[])[];
}

const arbPlan: fc.Arbitrary<Plan> = fc.record({
  run: fc.integer({ min: 1, max: 12 }),
  single: fc.option(fc.nat({ max: MAX_OUTPUTS - 1 }), { nil: undefined }),
  mask: fc.array(fc.boolean(), { minLength: MAX_OUTPUTS, maxLength: MAX_OUTPUTS }),
  reasons: fc.array(
    fc
      .uniqueArray(fc.integer({ min: 0, max: REASONS.length - 1 }), { minLength: 1, maxLength: 3 })
      .map((ns) => [...ns].sort((a, b) => a - b)),
    { minLength: MAX_OUTPUTS, maxLength: MAX_OUTPUTS },
  ),
});

/** The clean answer for every output of a request, by kind. */
function cleanAnswer(binding: ResolvedBinding, count: number): CellResult[] {
  if (binding.kind === 'bounds') return [{ kind: 'value', value: binding.lower }];
  if (binding.kind === 'totals') {
    return Array.from({ length: count }, (): CellResult => ({ kind: 'value', value: 0 }));
  }
  return [{ kind: 'value', value: 1 }];
}

/** The outputs that answer cannot-test in a request of `count` outputs: at least one. */
function maskedIndexes(plan: Plan, count: number): number[] {
  if (count > MAX_OUTPUTS) throw new Error(`a request has ${String(count)} outputs, more than the plan covers`);
  if (plan.single !== undefined) return [plan.single % count];
  const picked: number[] = [];
  for (let i = 0; i < count; i += 1) if (plan.mask[i] === true) picked.push(i);
  return picked.length > 0 ? picked : [0];
}

type Reasons = [CannotTestReason, ...CannotTestReason[]];

function reasonsAt(plan: Plan, i: number): Reasons {
  const [first, ...rest] = (plan.reasons[i] ?? [0]).map(
    (n): CannotTestReason => structuredClone(REASONS[n] ?? { type: 'unparsable' }),
  );
  return [first ?? { type: 'unparsable' }, ...rest];
}

class LateCannotTestPort implements ScenarioPort {
  readonly log: ScenarioRequest[] = [];
  private readonly binding: ResolvedBinding;
  private readonly plan: Plan;

  constructor(binding: ResolvedBinding, plan: Plan) {
    this.binding = binding;
    this.plan = plan;
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    this.log.push(structuredClone(request));
    const count = request.outputs.length;
    let results: CellResult[];
    if (this.log.length === this.plan.run) {
      const masked = maskedIndexes(this.plan, count);
      results = request.outputs.map((_o, i): CellResult => {
        if (!masked.includes(i)) return { kind: 'value', value: 0 };
        return { kind: 'cannotTest', reasons: reasonsAt(this.plan, i) };
      });
    } else {
      results = cleanAnswer(this.binding, count);
    }
    return Promise.resolve({ kind: 'outcome', outcome: { results, runDurationMs: 0 } });
  }
}

function depsFor(port: ScenarioPort, index: CellIndex, config: CheckConfig): CheckDeps {
  return {
    port,
    index,
    config,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
}

const ruleOf = (spec: RuleSpec): Rule => ({ id: 1, revision: 1, spec });

describe("Property 23: Can't test sends no probes and lists cells in order", () => {
  it('a cannot-test result at any run gives Can\'t test with the cells in output order', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbPlan,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ({ index, spec }, plan, budget, cap) => {
          const validated = validateBinding(spec, index);
          if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
          const port = new LateCannotTestPort(validated.binding, plan);
          const result = await checkRule(
            depsFor(port, index, { probeBudget: budget, narrowingCap: cap }),
            ruleOf(spec),
          );
          if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

          const first = port.log[0];
          if (first === undefined) throw new Error('no Baseline_Run was sent');
          expect(first.inputs).toEqual([]);

          if (port.log.length < plan.run) {
            // The chosen run was never needed: nothing answered cannot-test, so the rule holds.
            expect(result.status).toBe('holds');
            expect(result.cantTest).toBeUndefined();
            return;
          }

          // The chosen run was sent and was the last one: no probe follows a cannot-test result.
          expect(port.log.length).toBe(plan.run);
          if (plan.run === 1) expect(port.log.length).toBe(1);

          expect(result.status).toBe('cantTest');
          expect(result.broken).toBeUndefined();
          expect(result.notRun).toBeUndefined();

          const request = port.log[plan.run - 1];
          if (request === undefined) throw new Error('missing request');
          const expected = maskedIndexes(plan, request.outputs.length).map((i) => {
            const output = request.outputs[i];
            if (output === undefined) throw new Error('missing output');
            return {
              cell: { sheet: output.sheet, address: output.address },
              reasons: reasonsAt(plan, i),
            };
          });
          expect(result.cantTest?.cells).toEqual(expected);

          // Total_Cell or Watched_Cell comes first in the request, then the Row_Cells in rule order.
          const binding = validated.binding;
          const watched = binding.kind === 'totals' ? [binding.total, ...binding.rows] : [binding.watched];
          expect(request.outputs.map((o) => `${o.sheet}!${o.address}`)).toEqual(
            watched.map((c) => `${c.sheet}!${c.address}`),
          );
        },
      ),
      { numRuns: RUNS },
    );
  });

  // A Totals rule over A1 on the grid 0 to 8 (load 0). The Row_Cells C1 and C2 answer 1 each; the
  // Total_Cell answers 2, or 3 once A1 is at least t, so a probe breaks the rule and narrowing
  // starts. The run numbered k, a narrowing run, answers cannot-test for C2 alone with an ordered
  // list of reasons. A cannot-test result outranks the break found earlier (design, Status), so the
  // rule is Can't test, not Broken (PR #60 review round 1, should fix 1).
  const totalsModel: WorkbookModel = {
    fileName: 'totals.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'C1', kind: 'formula', formula: 'A1*1' },
          { address: 'C2', kind: 'formula', formula: 'A1*2' },
          { address: 'D10', kind: 'formula', formula: 'C1+C2' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
  const totalsSpec: RuleSpec = {
    kind: 'totals',
    total: { sheet: 'Sheet1', address: 'D10' },
    rows: [{ sheet: 'Sheet1', range: 'C1:C2' }],
    inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe: { min: 0, max: 8, resolution: 1 } }],
  };
  // Spec 1's order: a formula that cannot be read comes before a one-cell lookup table (round 2, should fix 6).
  const LATE_REASONS: Reasons = [{ type: 'unparsable' }, { type: 'oneCellLookup' }];

  class PlantedTotalsPort implements ScenarioPort {
    readonly log: ScenarioRequest[] = [];
    constructor(
      private readonly threshold: number,
      private readonly cannotTestRun: number,
    ) {}

    run(request: ScenarioRequest): Promise<PortResult> {
      this.log.push(structuredClone(request));
      const a1 = request.inputs.find((a) => a.address === 'A1')?.value ?? 0;
      const breaks = typeof a1 === 'number' && a1 >= this.threshold;
      const results: CellResult[] = [
        { kind: 'value', value: breaks ? 3 : 2 },
        { kind: 'value', value: 1 },
        this.log.length === this.cannotTestRun
          ? { kind: 'cannotTest', reasons: structuredClone(LATE_REASONS) }
          : { kind: 'value', value: 1 },
      ];
      return Promise.resolve({ kind: 'outcome', outcome: { results, runDurationMs: 0 } });
    }
  }

  it("a cannot-test Row_Cell in a narrowing run after a break gives Can't test, not Broken", async () => {
    const index = buildCellIndex(totalsModel);
    let reached = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 2, max: 20 }),
        fc.integer({ min: 1, max: 10 }),
        fc.nat(),
        async (threshold, budget, cap, pick) => {
          const config = { probeBudget: budget, narrowingCap: cap };
          // First without a cannot-test answer, to find the breaking probe and the narrowing runs.
          const clean = new PlantedTotalsPort(threshold, 0);
          const plain = await checkRule(depsFor(clean, index, config), ruleOf(totalsSpec));
          if (plain === 'stale' || plain === 'engineFailed') throw new Error(`unexpected ${plain}`);
          expect(plain.status).toBe('broken');
          const breakAt = clean.log.findIndex((r) => {
            const a1 = r.inputs.find((a) => a.address === 'A1')?.value;
            return typeof a1 === 'number' && a1 >= threshold;
          });
          expect(breakAt).toBeGreaterThan(0);
          // Totals stops probing at the first break, so every later run is a narrowing run.
          const narrowingRuns = clean.log.length - (breakAt + 1);
          if (narrowingRuns === 0) return;
          reached += 1;
          const k = breakAt + 2 + (pick % narrowingRuns);

          const port = new PlantedTotalsPort(threshold, k);
          const result = await checkRule(depsFor(port, index, config), ruleOf(totalsSpec));
          if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
          expect(port.log).toHaveLength(k);
          expect(result.status).toBe('cantTest');
          expect(result.broken).toBeUndefined();
          expect(result.cantTest?.cells).toEqual([{ cell: { sheet: 'Sheet1', address: 'C2' }, reasons: LATE_REASONS }]);
        },
      ),
      { numRuns: RUNS },
    );
    // Narrowing runs exist in most cases, so the late answer was really planted after a break.
    expect(reached).toBeGreaterThan(RUNS / 2);
  });
});
