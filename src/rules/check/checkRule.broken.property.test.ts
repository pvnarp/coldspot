/**
 * Feature: rules-check, Property 24: Broken exactly when a scenario breaks
 * Validates: Requirements 12.3, 19.4
 *
 * Generator: a rule of every kind and pattern (`arbRule`), a probe budget of 0 to 30, a narrowing
 * cap of 0 to 30, and a plain-data table function (`Fn`: a mode, a salt and a list of picks). The
 * function answers each request from the effective value of every Input_Cell (the assignment when
 * the request has one, otherwise the load value), so the answer to one scenario never depends on
 * the order of runs. In "clean" mode no scenario can break the rule; in "noisy" mode the picks give
 * numbers, errors and text, so many functions break and many do not. A run number for a
 * cannot-test answer and one for a rejection (0 means none) are generated too.
 *
 * Oracle, written here and not taken from the code under test: a judge over the port's request log
 * and its answers. It finds a break when some run sent has an output outside the bounds, a total
 * that is not the sum of its rows, a row or output that is not a number where one is needed, a
 * Direction pair of sent values where the higher value gives a lower output (outputs are whole
 * numbers, so the tolerance never matters), a changed Resort run that differs from the Baseline_Run,
 * or a changed Offsetting run that differs from the Reference run sent for the same X. The rule must
 * then be Broken, unless a cannot-test answer or a rejection came at a run that was sent, in which
 * case it must be Can't test or Not_Run and never Broken. Otherwise it must hold. A rule with a
 * failed binding sends nothing and is never Broken.
 *
 * Limits: answers come from a double port, not the real engine. The Direction oracle works because
 * a pair of sent values with a lower output at the higher value always implies an adjacent such pair
 * among the sent values. Shrinks to the smallest function, rule and budget.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, InputAssignment, ScalarValue, ScenarioRequest } from '../../model/results';
import { arbFaultyRule, arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, ResolvedBinding, ResolvedCell, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;
const TOL = 0.000001;

interface Fn {
  readonly mode: 'clean' | 'noisy';
  readonly salt: number;
  /** Each pick is 0 to 9. Used modulo the list length. */
  readonly picks: readonly number[];
}

const arbPick: fc.Arbitrary<number> = fc.oneof(
  { weight: 14, arbitrary: fc.integer({ min: 0, max: 7 }) },
  { weight: 1, arbitrary: fc.constant(8) },
  { weight: 1, arbitrary: fc.constant(9) },
);

const arbFn: fc.Arbitrary<Fn> = fc.record({
  mode: fc.constantFrom<'clean' | 'noisy'>('clean', 'noisy', 'noisy'),
  salt: fc.integer({ min: 0, max: 1000 }),
  picks: fc.array(arbPick, { minLength: 1, maxLength: 6 }),
});

interface Plan {
  readonly fn: Fn;
  /** 0 means no cannot-test answer. */
  readonly cannotTestAt: number;
  /** 0 means no rejection. */
  readonly rejectAt: number;
}

const arbPlan: fc.Arbitrary<Plan> = fc.record({
  fn: arbFn,
  cannotTestAt: fc.oneof({ weight: 6, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 12 }) }),
  rejectAt: fc.oneof({ weight: 6, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 12 }) }),
});

/** The value a cell has in a request: its assignment, or the load value. */
function effective(request: ScenarioRequest, cell: ResolvedCell, load: ScalarValue): ScalarValue {
  const a = request.inputs.find((i: InputAssignment) => i.sheet === cell.sheet && i.address === cell.address);
  return a === undefined ? load : a.value;
}

function hashOf(parts: readonly ScalarValue[], salt: number): number {
  const text = JSON.stringify(parts);
  let h = salt;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) % 1000003;
  return h;
}

function loadRaw(c: { type: string; value?: unknown }): ScalarValue {
  return c.value === undefined ? null : (c.value as ScalarValue);
}

/** The effective values of the rule's Input_Cells, in rule order. */
function stateOf(binding: ResolvedBinding, request: ScenarioRequest): ScalarValue[] {
  switch (binding.kind) {
    case 'direction':
      return [effective(request, binding.input.cell, binding.input.load)];
    case 'bounds':
    case 'totals':
      return binding.inputs.map((i) => effective(request, i.cell, i.load));
    case 'resort':
      return binding.block.cells.map((c, i) => effective(request, c, loadRaw(binding.block.loads[i] ?? { type: 'none' })));
    case 'offsetting':
      return [
        effective(request, binding.base.cell, binding.base.load),
        effective(request, binding.refund, binding.refundLoad),
        effective(request, binding.rebooking, binding.rebookingLoad),
      ];
  }
}

function answer(binding: ResolvedBinding, fn: Fn, request: ScenarioRequest): CellResult[] {
  const state = stateOf(binding, request);
  const idx = hashOf(state, fn.salt);
  const pick = (k: number): number => fn.picks[(idx + k) % fn.picks.length] ?? 0;
  const noisy = fn.mode === 'noisy';
  const num = (value: number): CellResult => ({ kind: 'value', value });
  const err: CellResult = { kind: 'error', code: '#DIV/0!' };
  const text: CellResult = { kind: 'value', value: 'x' };

  switch (binding.kind) {
    case 'direction': {
      if (!noisy) return [num(Math.floor(Number(state[0])))];
      const p = pick(0);
      return [p === 8 ? err : p === 9 ? text : num(p)];
    }
    case 'bounds': {
      const mid = (binding.lower + binding.upper) / 2;
      if (!noisy) return [num(mid)];
      const p = pick(0);
      const table: CellResult[] = [
        num(binding.lower),
        num(binding.upper),
        num(mid),
        num(mid),
        num(mid),
        num(binding.lower - 1),
        num(binding.upper + 1),
        num(mid),
        err,
        text,
      ];
      return [table[p] ?? num(mid)];
    }
    case 'totals': {
      const rows: CellResult[] = binding.rows.map((_c, i): CellResult => {
        if (!noisy) return num(i + 1);
        const p = pick(i);
        if (p <= 5) return num(p);
        if (p <= 7) return { kind: 'value', value: null };
        return p === 8 ? err : text;
      });
      const sum = rows.reduce((acc, r) => acc + (r.kind === 'value' && typeof r.value === 'number' ? r.value : 0), 0);
      const q = noisy ? pick(binding.rows.length) : 0;
      const total: CellResult = q === 8 ? num(sum + 1) : q === 9 ? err : num(sum);
      return [total, ...rows];
    }
    case 'resort':
      return [num(noisy ? pick(0) % 8 : 0)];
    case 'offsetting': {
      const base = Math.floor(Number(state[0]));
      const bump = noisy ? hashOf([state[1] ?? null, state[2] ?? null], fn.salt) % 3 : 0;
      return [num(base + bump)];
    }
  }
}

interface Sent {
  readonly request: ScenarioRequest;
  readonly results: readonly CellResult[];
}

class TablePort implements ScenarioPort {
  readonly sent: Sent[] = [];
  private readonly binding: ResolvedBinding;
  private readonly plan: Plan;

  constructor(binding: ResolvedBinding, plan: Plan) {
    this.binding = binding;
    this.plan = plan;
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    const copy = structuredClone(request);
    const run = this.sent.length + 1;
    let results = answer(this.binding, this.plan.fn, copy);
    if (this.plan.cannotTestAt === run) {
      results = copy.outputs.map((): CellResult => ({ kind: 'cannotTest', reasons: [{ type: 'unparsable' }] }));
    }
    this.sent.push({ request: copy, results: structuredClone(results) });
    if (this.plan.rejectAt === run) {
      return Promise.resolve({ kind: 'rejected', rejection: { code: 'no_workbook' } });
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

// ---- The independent judge ----

/** The number of a result, or undefined when it is not a number. */
function numberOf(r: CellResult | undefined): number | undefined {
  return r !== undefined && r.kind === 'value' && typeof r.value === 'number' ? r.value : undefined;
}

function sentBreaks(binding: ResolvedBinding, sent: readonly Sent[]): boolean {
  switch (binding.kind) {
    case 'bounds':
      return sent.some((s) => {
        const v = numberOf(s.results[0]);
        return v === undefined || v < binding.lower - TOL || v > binding.upper + TOL;
      });
    case 'totals':
      return sent.some((s) => {
        const [total, ...rows] = s.results;
        let sum = 0;
        for (const r of rows) {
          if (r.kind === 'value' && r.value === null) continue;
          const v = numberOf(r);
          if (v === undefined) return true;
          sum += v;
        }
        const t = numberOf(total);
        return t === undefined || Math.abs(t - sum) > TOL;
      });
    case 'direction': {
      const points: { v: number; out: number }[] = [];
      for (const s of sent) {
        const out = numberOf(s.results[0]);
        if (out === undefined) return true;
        const v = effective(s.request, binding.input.cell, binding.input.load);
        points.push({ v: Number(v), out });
      }
      return points.some((a) => points.some((b) => a.v < b.v && b.out < a.out - TOL));
    }
    case 'resort': {
      const first = numberOf(sent[0]?.results[0]);
      return sent.slice(1).some((s) => {
        const v = numberOf(s.results[0]);
        return first === undefined || v === undefined || Math.abs(v - first) > TOL;
      });
    }
    case 'offsetting': {
      const view = (s: Sent): { x: number; refund: number; rebooking: number; out: number | undefined } => ({
        x: Number(effective(s.request, binding.base.cell, binding.base.load)),
        refund: Number(effective(s.request, binding.refund, binding.refundLoad)),
        rebooking: Number(effective(s.request, binding.rebooking, binding.rebookingLoad)),
        out: numberOf(s.results[0]),
      });
      const views = sent.map(view);
      return views.slice(1).some((c) => {
        if (c.refund === 0) return false;
        const ref = views.find((r) => r.x === c.x && r.refund === 0 && r.rebooking === 0);
        if (ref === undefined) throw new Error('a changed run was sent with no Reference run for its X');
        return c.out === undefined || ref.out === undefined || Math.abs(c.out - ref.out) > TOL;
      });
    }
  }
}

describe('Property 24: Broken exactly when a scenario breaks', () => {
  it('a rule is Broken exactly when the binding passed, a scenario sent breaks it, and no cannot-test answer or rejection came', async () => {
    const tally = { broken: 0, holds: 0 };
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbPlan,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ({ index, spec }, plan, budget, cap) => {
          const validated = validateBinding(spec, index);
          if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
          const binding = validated.binding;
          const port = new TablePort(binding, plan);
          const result = await checkRule(depsFor(port, index, { probeBudget: budget, narrowingCap: cap }), ruleOf(spec));
          if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

          const ctRan = plan.cannotTestAt !== 0 && port.sent.length >= plan.cannotTestAt;
          const rejRan = plan.rejectAt !== 0 && port.sent.length >= plan.rejectAt;
          if (ctRan || rejRan) {
            // The earlier of the two stopped the rule, and a rule that was stopped is never Broken.
            expect(result.status).not.toBe('broken');
            expect(result.status).not.toBe('holds');
            expect(result.broken).toBeUndefined();
            const ct = ctRan ? plan.cannotTestAt : Number.POSITIVE_INFINITY;
            const rj = rejRan ? plan.rejectAt : Number.POSITIVE_INFINITY;
            expect(result.status).toBe(ct < rj ? 'cantTest' : 'notRun');
            expect(port.sent.length).toBe(Math.min(ct, rj));
            return;
          }

          const breaks = sentBreaks(binding, port.sent);
          tally[breaks ? 'broken' : 'holds'] += 1;
          expect(result.status).toBe(breaks ? 'broken' : 'holds');
          expect(result.broken !== undefined).toBe(breaks);
          expect(result.cantTest).toBeUndefined();
          expect(result.notRun).toBeUndefined();
        },
      ),
      { numRuns: RUNS },
    );
    // The generator reaches both outcomes, so the property is not true by emptiness.
    expect(tally.broken).toBeGreaterThan(0);
    expect(tally.holds).toBeGreaterThan(0);
  });

  it('a rule with a failed binding sends nothing and is never Broken', async () => {
    await fc.assert(
      fc.asyncProperty(arbFaultyRule, arbPlan, async ({ index, faulty }, plan) => {
        const port: ScenarioPort & { sent: number } = {
          sent: 0,
          run(): Promise<PortResult> {
            this.sent += 1;
            return Promise.reject(new Error('a run was sent for a failed binding'));
          },
        };
        void plan;
        const result = await checkRule(depsFor(port, index, { probeBudget: 10, narrowingCap: 10 }), ruleOf(faulty));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
        expect(port.sent).toBe(0);
        expect(result.status).toBe('notRun');
        expect(result.broken).toBeUndefined();
      }),
      { numRuns: RUNS },
    );
  });

  it('a planted Bounds break is Broken and a clean function holds', async () => {
    const { buildCellIndex } = await import('../cellIndex');
    const index = buildCellIndex({
      fileName: 'test.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'Sheet1',
          visibility: 'visible',
          cells: [
            { address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } },
            { address: 'B1', kind: 'formula', formula: 'A1*2' },
          ],
        },
      ],
      names: [],
      externalLinks: [],
    });
    const spec: RuleSpec = {
      kind: 'bounds',
      watched: { sheet: 'Sheet1', address: 'B1' },
      lower: 0,
      upper: 10,
      inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } }],
    };
    const validated = validateBinding(spec, index);
    if (!validated.ok) throw new Error('the planted rule does not validate');
    // Picks 5 (below the lower bound) everywhere: the Baseline_Run breaks.
    const broken = new TablePort(validated.binding, { fn: { mode: 'noisy', salt: 0, picks: [5] }, cannotTestAt: 0, rejectAt: 0 });
    const r1 = await checkRule(depsFor(broken, index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (r1 === 'stale' || r1 === 'engineFailed') throw new Error(`unexpected ${r1}`);
    expect(r1.status).toBe('broken');
    const clean = new TablePort(validated.binding, { fn: { mode: 'clean', salt: 0, picks: [5] }, cannotTestAt: 0, rejectAt: 0 });
    const r2 = await checkRule(depsFor(clean, index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (r2 === 'stale' || r2 === 'engineFailed') throw new Error(`unexpected ${r2}`);
    expect(r2.status).toBe('holds');
  });
});
