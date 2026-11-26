/**
 * Feature: rules-check, Property 24: Broken exactly when a scenario breaks
 * Validates: Requirements 12.3, 19.4
 *
 * Generator: a rule of every kind and pattern (`arbRule`), a probe budget of 0 to 30, a narrowing
 * cap of 0 to 30, and a plain-data table function (`Fn`: a mode, a salt and a list of picks). The
 * function answers each request from the effective value of every Input_Cell (the assignment when
 * the request has one, otherwise the load value), so the answer to one scenario never depends on
 * the order of runs. In "clean" mode no scenario can break the rule; in "noisy" mode the picks give
 * numbers, errors and text, so many functions break and many do not. Direction outputs are scaled
 * by 1 or by a millionth or half a millionth, and a "drift" mode lowers the output by exactly one
 * millionth per grid step, so drops equal to the tolerance (0.000002, 0.000001, 0) occur. Bounds
 * outputs include values one millionth and half a millionth outside each bound, and Unchanged
 * outputs include error values, so two matching #N/A results must hold (PR #60 review round 1,
 * should fix 6). A run number for a cannot-test answer and one for a rejection (0 means none) are
 * generated too.
 *
 * Oracle, written here and not taken from the code under test: a judge over the port's request log
 * and its answers. It finds a break when some run sent has an output below the lower bound or above
 * the upper bound by more than the tolerance (`lower - out > TOL`, `out - upper > TOL`), a total that
 * is not the sum of its rows, a row or output that is not a number where one is needed, a Direction
 * pair of adjacent probed values (in value order) whose output drops by more than the tolerance
 * (`atLower - atHigher > TOL`), a changed Resort run whose output is not equal to the Baseline_Run's,
 * or a changed Offsetting run whose output is not equal to that of the explicit Reference request
 * (X, 0, 0) sent before it for the same X. Equal means numbers within the tolerance, errors with the
 * same code, the same text or boolean, or both empty. The rule must then be Broken, unless a
 * cannot-test answer or a rejection came at a run that was sent, in which case it must be Can't
 * test or Not_Run and never Broken. Otherwise it must hold. A rule with a failed binding sends
 * nothing and is never Broken.
 *
 * Limits: answers come from a double port, not the real engine. The Direction judge looks only at
 * the Baseline_Run and the probe runs, since narrowing runs between a pair can split one drop into
 * drops within the tolerance. The number of those runs is worked out here from the grid (Decision
 * R7: Direction probes run to the end unless a probe is not a number, and a space this small is
 * listed whole), not taken from a production run (PR #60 review round 2, should fix 3). A second
 * run against a constant function must send the same number. Shrinks to the smallest function,
 * rule and budget.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../../model/findings';
import type { CellResult, InputAssignment, ScalarValue, ScenarioRequest } from '../../model/results';
import { arbFaultyRule, arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, ResolvedBinding, ResolvedCell, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;
const TOL = 0.000001;

interface Fn {
  /** "drift" is Direction only; other kinds answer as in "clean". */
  readonly mode: 'clean' | 'noisy' | 'drift';
  readonly salt: number;
  /** The factor on noisy Direction numbers. */
  readonly scale: number;
  /** Each pick is 0 to 9. Used modulo the list length. */
  readonly picks: readonly number[];
}

const arbPick: fc.Arbitrary<number> = fc.oneof(
  { weight: 14, arbitrary: fc.integer({ min: 0, max: 7 }) },
  { weight: 1, arbitrary: fc.constant(8) },
  { weight: 1, arbitrary: fc.constant(9) },
);

const arbFn: fc.Arbitrary<Fn> = fc.record({
  mode: fc.constantFrom<'clean' | 'noisy' | 'drift'>('clean', 'noisy', 'noisy', 'drift'),
  salt: fc.integer({ min: 0, max: 1000 }),
  scale: fc.constantFrom(1, 0.000001, 0.0000005),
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
  const na: CellResult = { kind: 'error', code: '#N/A' };
  const text: CellResult = { kind: 'value', value: 'x' };

  switch (binding.kind) {
    case 'direction': {
      if (fn.mode === 'drift') {
        // One millionth lower per grid step, so adjacent grid values drop by the tolerance itself.
        return [num(-Math.round(Number(state[0]) / binding.input.probe.resolution) * 0.000001)];
      }
      if (!noisy) return [num(Math.floor(Number(state[0])))];
      const p = pick(0);
      return [p === 8 ? err : p === 9 ? text : num(p * fn.scale)];
    }
    case 'bounds': {
      const mid = (binding.lower + binding.upper) / 2;
      if (!noisy) return [num(mid)];
      const p = pick(0);
      const table: CellResult[] = [
        num(binding.lower),
        num(binding.upper),
        num(mid),
        num(binding.lower - 0.000001),
        num(binding.upper + 0.000001),
        num(binding.lower - 1),
        num(binding.upper + 1),
        num(binding.lower - 0.0000005),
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
    case 'resort': {
      // A clean function with an odd salt answers #N/A everywhere, which must hold.
      if (!noisy) return [fn.salt % 2 === 1 ? na : num(0)];
      const p = pick(0);
      return [p <= 5 ? num(p) : p <= 7 ? na : p === 8 ? err : text];
    }
    case 'offsetting': {
      if (!noisy && fn.salt % 2 === 1) return [na];
      const base = Math.floor(Number(state[0]));
      const bump = noisy ? hashOf([state[1] ?? null, state[2] ?? null], fn.salt) % 4 : 0;
      return [bump === 3 ? na : num(base + bump)];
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

/** Equal as Requirement 9 says: numbers within the tolerance, errors by code, the rest exactly. */
function same(a: CellResult | undefined, b: CellResult | undefined): boolean {
  if (a === undefined || b === undefined || a.kind === 'cannotTest' || b.kind === 'cannotTest') return false;
  if (a.kind === 'error' || b.kind === 'error') return a.kind === 'error' && b.kind === 'error' && a.code === b.code;
  if (typeof a.value === 'number' && typeof b.value === 'number') return Math.abs(a.value - b.value) <= TOL;
  return a.value === b.value;
}

/** The value a request assigns to a cell, or undefined when it assigns none. */
function assigned(request: ScenarioRequest, cell: ResolvedCell): ScalarValue | undefined {
  return request.inputs.find((i) => i.sheet === cell.sheet && i.address === cell.address)?.value;
}

/**
 * Whether the runs sent break the rule. `probed` is the number of leading runs that are the
 * Baseline_Run and the probe runs; only the Direction judge uses it.
 */
/**
 * The explicit Reference request (X, 0, 0) sent before changed run `i`, never the Baseline_Run, or
 * undefined when run `i` is not a changed run.
 */
function referenceBefore(binding: ResolvedBinding, sent: readonly Sent[], i: number): Sent | undefined {
  if (binding.kind !== 'offsetting') return undefined;
  const c = sent[i];
  if (c === undefined) return undefined;
  const refund = assigned(c.request, binding.refund);
  if (refund === undefined || refund === 0) return undefined;
  const x = assigned(c.request, binding.base.cell);
  const ref = sent
    .slice(0, i)
    .find(
      (r) =>
        r.request.inputs.length > 0 &&
        assigned(r.request, binding.base.cell) === x &&
        assigned(r.request, binding.refund) === 0 &&
        assigned(r.request, binding.rebooking) === 0,
    );
  if (ref === undefined) throw new Error('a changed run was sent with no Reference request for its X');
  return ref;
}

/**
 * Whether two error values with the same code were compared and found equal: a Resort run against
 * the Baseline_Run, or a changed Offsetting run against its Reference (should fix 5).
 */
function matchedErrors(binding: ResolvedBinding, sent: readonly Sent[]): boolean {
  const bothErrors = (a: CellResult | undefined, b: CellResult | undefined): boolean => a?.kind === 'error' && same(a, b);
  if (binding.kind === 'resort') {
    const first = sent[0]?.results[0];
    return sent.slice(1).some((s) => bothErrors(s.results[0], first));
  }
  return sent.some((c, i) => {
    const ref = referenceBefore(binding, sent, i);
    return ref !== undefined && bothErrors(c.results[0], ref.results[0]);
  });
}

function sentBreaks(binding: ResolvedBinding, sent: readonly Sent[], probed: number): boolean {
  switch (binding.kind) {
    case 'bounds':
      return sent.some((s) => {
        const v = numberOf(s.results[0]);
        return v === undefined || binding.lower - v > TOL || v - binding.upper > TOL;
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
      for (const s of sent.slice(0, probed)) {
        const out = numberOf(s.results[0]);
        if (out === undefined) return true;
        const v = effective(s.request, binding.input.cell, binding.input.load);
        points.push({ v: Number(v), out });
      }
      // Adjacent probed values in value order only, with the difference compared as written.
      points.sort((a, b) => a.v - b.v);
      return points.some((higher, i) => {
        const lower = points[i - 1];
        return lower !== undefined && lower.out - higher.out > TOL;
      });
    }
    case 'resort': {
      const first = sent[0]?.results[0];
      return sent.slice(1).some((s) => !same(s.results[0], first));
    }
    case 'offsetting':
      // Each changed run against the explicit Reference request (X, 0, 0) sent before it, never
      // the Baseline_Run, even when the loads make the baseline look the same.
      return sent.some((c, i) => {
        const ref = referenceBefore(binding, sent, i);
        return ref !== undefined && !same(c.results[0], ref.results[0]);
      });
  }
}

/**
 * The Baseline_Run and the probe runs of a Direction rule whose probes are all numbers, worked out
 * from the grid: its distinct members are the series `min + k x resolution` up to `max`, `max`,
 * the load value, and 0 when it is in range (design, Resolution_Grid). The load scenario is the
 * Baseline_Run, so the space is one smaller. The generated ranges are small and exact in binary.
 */
function directionProbedRuns(binding: ResolvedBinding, budget: number): number {
  if (binding.kind !== 'direction') return Number.POSITIVE_INFINITY;
  const { min, max, resolution } = binding.input.probe;
  const members = new Set<number>();
  for (let k = 0; min + k * resolution <= max; k += 1) members.add(min + k * resolution);
  members.add(max);
  members.add(binding.input.load);
  if (min <= 0 && max >= 0) members.add(0);
  return 1 + Math.min(budget, members.size - 1);
}

/** The number of runs a Direction rule sends against a constant function: the Baseline_Run and its probes. */
async function probedRuns(binding: ResolvedBinding, index: CellIndex, spec: RuleSpec, config: CheckConfig): Promise<number> {
  if (binding.kind !== 'direction') return Number.POSITIVE_INFINITY;
  let runs = 0;
  // A constant output never drops, so the rule holds and no narrowing run is sent.
  const flat: ScenarioPort = {
    run: () => {
      runs += 1;
      return Promise.resolve({ kind: 'outcome', outcome: { results: [{ kind: 'value', value: 0 }], runDurationMs: 0 } });
    },
  };
  const result = await checkRule(depsFor(flat, index, config), ruleOf(spec));
  if (result === 'stale' || result === 'engineFailed' || result.status !== 'holds') {
    throw new Error('a constant Direction function did not hold');
  }
  return runs;
}

describe('Property 24: Broken exactly when a scenario breaks', () => {
  it('a rule is Broken exactly when the binding passed, a scenario sent breaks it, and no cannot-test answer or rejection came', async () => {
    const tally = { broken: 0, holds: 0, errorHolds: 0 };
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

          const config = { probeBudget: budget, narrowingCap: cap };
          const probed = directionProbedRuns(binding, budget);
          // The independent count agrees with what a constant function makes production send.
          if (binding.kind === 'direction') expect(await probedRuns(binding, index, spec, config)).toBe(probed);
          const breaks = sentBreaks(binding, port.sent, probed);
          tally[breaks ? 'broken' : 'holds'] += 1;
          if (!breaks && matchedErrors(binding, port.sent)) tally.errorHolds += 1;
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
    // Unchanged rules that compared matching errors were judged and held (round 1, should fix 6;
    // round 2, should fix 5: only a real comparison of two errors counts). The fixed case below
    // shows it without depending on the seed.
    expect(tally.errorHolds).toBeGreaterThan(0);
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
    const broken = new TablePort(validated.binding, { fn: { mode: 'noisy', salt: 0, scale: 1, picks: [5] }, cannotTestAt: 0, rejectAt: 0 });
    const r1 = await checkRule(depsFor(broken, index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (r1 === 'stale' || r1 === 'engineFailed') throw new Error(`unexpected ${r1}`);
    expect(r1.status).toBe('broken');
    const clean = new TablePort(validated.binding, { fn: { mode: 'clean', salt: 0, scale: 1, picks: [5] }, cannotTestAt: 0, rejectAt: 0 });
    const r2 = await checkRule(depsFor(clean, index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (r2 === 'stale' || r2 === 'engineFailed') throw new Error(`unexpected ${r2}`);
    expect(r2.status).toBe('holds');
  });

  // Fixed cases at the tolerance (PR #60 review round 1, should fix 6). B1 answers by A1 alone.
  const fixedIndex = buildCellIndex({
    fileName: 'tolerance.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'B1', kind: 'formula', formula: 'A1*2' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  });
  const byA1 = (out: (a1: number) => number): ScenarioPort => ({
    run: (request) => {
      const a1 = request.inputs.find((a) => a.address === 'A1')?.value ?? 0;
      const value = out(Number(a1));
      return Promise.resolve({ kind: 'outcome', outcome: { results: [{ kind: 'value', value }], runDurationMs: 0 } });
    },
  });
  const statusOf = async (port: ScenarioPort, spec: RuleSpec): Promise<string> => {
    const r = await checkRule(depsFor(port, fixedIndex, { probeBudget: 10, narrowingCap: 10 }), ruleOf(spec));
    if (r === 'stale' || r === 'engineFailed') throw new Error(`unexpected ${r}`);
    return r.status;
  };
  const directionOn = (resolution: number): RuleSpec => ({
    kind: 'direction',
    input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 2, resolution } },
    watched: { sheet: 'Sheet1', address: 'B1' },
  });
  const micro = (a1: number): number => [0.000002, 0.000001, 0][a1] ?? 0;

  it('Direction outputs 0.000002, 0.000001, 0 at adjacent values hold, and 0.000002 then 0 breaks', async () => {
    // Each adjacent drop equals the tolerance, so the rule holds; an all-pairs judge would say Broken.
    expect(await statusOf(byA1(micro), directionOn(1))).toBe('holds');
    // With only 0 and 2 on the grid, the one drop is 0.000002, above the tolerance.
    expect(await statusOf(byA1(micro), directionOn(2))).toBe('broken');
  });

  it('Bounds lower 1 breaks at 0.999999 and holds at 0.9999995', async () => {
    const bounds: RuleSpec = {
      kind: 'bounds',
      watched: { sheet: 'Sheet1', address: 'B1' },
      lower: 1,
      upper: 2,
      inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe: { min: 0, max: 2, resolution: 1 } }],
    };
    // 1 - 0.999999 is 0.0000010000000000287557, above the tolerance; a judge that shifts the bound
    // to 1 - 0.000001 sees 0.999999 inside it.
    expect(await statusOf(byA1(() => 0.999999), bounds)).toBe('broken');
    expect(await statusOf(byA1(() => 0.9999995), bounds)).toBe('holds');
  });

  it('a Resort rule whose every run answers the same error holds, and a different error breaks', async () => {
    // Two matching #N/A values are equal (Requirement 9), so the rule holds after real comparisons
    // (PR #60 review round 2, should fix 5).
    const index = buildCellIndex({
      fileName: 'errors.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'Sheet1',
          visibility: 'visible',
          cells: [
            { address: 'A1', kind: 'constant', value: { type: 'number', value: 3 } },
            { address: 'A2', kind: 'constant', value: { type: 'number', value: 1 } },
            { address: 'A3', kind: 'constant', value: { type: 'number', value: 2 } },
            { address: 'C1', kind: 'formula', formula: 'A1' },
          ],
        },
      ],
      names: [],
      externalLinks: [],
    });
    const spec: RuleSpec = { kind: 'unchanged', pattern: 'resort', watched: { sheet: 'Sheet1', address: 'C1' }, sortBlock: { sheet: 'Sheet1', range: 'A1:A3' } };
    let runs = 0;
    const answer = (code: (n: number) => ErrorCode): ScenarioPort => ({
      run: () => {
        runs += 1;
        return Promise.resolve({ kind: 'outcome', outcome: { results: [{ kind: 'error', code: code(runs) } satisfies CellResult], runDurationMs: 0 } });
      },
    });
    const matching = await checkRule(depsFor(answer(() => '#N/A'), index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (matching === 'stale' || matching === 'engineFailed') throw new Error(`unexpected ${matching}`);
    expect(matching.status).toBe('holds');
    // Every one of the five other arrangements was compared with the Baseline_Run.
    expect(runs).toBe(6);
    runs = 0;
    const differs = await checkRule(
      depsFor(answer((n) => (n === 1 ? '#N/A' : '#DIV/0!')), index, { probeBudget: 5, narrowingCap: 5 }),
      ruleOf(spec),
    );
    if (differs === 'stale' || differs === 'engineFailed') throw new Error(`unexpected ${differs}`);
    expect(differs.status).toBe('broken');
  });

  it('a Direction drop between probes is not hidden by a short probe count', async () => {
    // Grid 0 to 2 by 1, load 0, budget 2: the Baseline_Run and two probes, all numbers. Outputs
    // (0, 1), (1, 0), (2, 2) drop from 0 to 1, so the rule is Broken; the judge must read all three
    // runs (PR #60 review round 2, should fix 3).
    const validated = validateBinding(directionOn(1), fixedIndex);
    if (!validated.ok) throw new Error('the fixed Direction rule does not validate');
    expect(directionProbedRuns(validated.binding, 2)).toBe(3);
    expect(directionProbedRuns(validated.binding, 1)).toBe(2);
    expect(directionProbedRuns(validated.binding, 30)).toBe(3);
    const out = (a1: number): number => [1, 0, 2][a1] ?? 0;
    expect(await statusOf(byA1(out), directionOn(1))).toBe('broken');
  });
});
