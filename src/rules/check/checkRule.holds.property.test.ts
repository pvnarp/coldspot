/**
 * Feature: rules-check, Property 22: Holds is clean
 * Validates: Requirements 12.2, 12.11, 14.4, 19.4, 19.5
 *
 * Generator: a rule of every kind and pattern (`arbRule`) with a probe budget of 0 to 30 and a
 * narrowing cap of 0 to 30, and a "clean" sheet function chosen from the resolved binding so that
 * no scenario can break the rule. The answers are computed from each request's inputs with a
 * generated slope of 0 (a constant, as before) or 1 to 5, so they move with the inputs (PR #60
 * review round 1, should fix 4):
 * - Direction: constant + slope x the Input_Cell value, so the output rises with the input;
 * - Offsetting: constant + slope x the Base_Cell value, so the output varies with X but each
 *   changed run equals the Reference at its X;
 * - Resort: constant + slope x the sum of the block's numbers, added in sorted order, so a
 *   rearrangement never changes it;
 * - Bounds: the lower bound, the upper bound or their midpoint, plus slope x the sum of the inputs,
 *   held inside the bounds;
 * - Totals: each Row_Cell answers a generated whole number plus slope x the sum of the inputs, or a
 *   real empty value (never replaced with 0), and the Total_Cell answers the sum of the numbers.
 *
 * Oracle, written here and not taken from the code under test: the port records every request with
 * its answers, and a separate judge in this file evaluates each recorded scenario (no cannot-test,
 * no error, bounds respected, total equal to the sum of the rows, one value everywhere for the
 * Unchanged kinds). Direction is judged pairwise: no run at a higher input answers lower than a
 * run at a lower input. Offsetting is judged per X: each changed run equals the Reference sent
 * before it at the same X. Resort answers one value everywhere.
 *
 * Checks: the oracle finds every scenario sent clean; the result is Holds with no broken, can't
 * test or not-run detail; `scenariosTried` equals the runs sent; the Baseline_Run was sent; the
 * probe and Reference runs sent stay within the budget, and a budget of 0 sends only the
 * Baseline_Run. Because every scenario is clean, no rule is Broken, Can't test or Not_Run.
 *
 * "Every budgeted probe run" is counted against a space size listed here, not by the code under
 * test: grids are the series, max, load and 0 when in range (exact in doubles because `arbRule`
 * ranges are whole or half numbers), Resort counts distinct row orders. When the scenarios left
 * after the load scenario and the required Probes (listed here too) are at most ENUM_LIMIT (4,000),
 * they are listed (Decision R7, "Small spaces"), so exactly min(budget, size) probe runs are sent;
 * a budget no larger than the required Probes is always used whole (PR #60 review round 1,
 * blocking 3; round 2, should fix 2). For Offsetting the run count is worked out from the required
 * pairs and the space: exact when the required part does not fit, when every drawn pair fits, or
 * when no drawn pair needs a new X's Reference; otherwise the budget or one less, one less only
 * when an unsent pair sits at an X with no Reference yet (round 2, blocking 1).
 *
 * Limits: answers come from functions in a double port, not the real engine. A space whose rest
 * after the required Probes is above ENUM_LIMIT is drawn and may give fewer runs than the budget by
 * design, so it is held only to the budget.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, InputAssignment, ScenarioRequest } from '../../model/results';
import { arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, ResolvedBinding, ResolvedProbe, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;

interface Clean {
  /** One whole number for the single-output kinds. */
  readonly constant: number;
  /** 0 for a constant answer; 1 to 5 to make the answer move with the inputs (should fix 4). */
  readonly slope: number;
  /** Pick 0, 1 or 2 for the Bounds answer. */
  readonly boundsPick: number;
  /** Row answers for Totals: a whole number, or null for an empty cell. */
  readonly rowAnswers: readonly (number | null)[];
}

const arbClean: fc.Arbitrary<Clean> = fc.record({
  constant: fc.integer({ min: -1000, max: 1000 }),
  slope: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 5 })),
  boundsPick: fc.integer({ min: 0, max: 2 }),
  rowAnswers: fc.array(fc.option(fc.integer({ min: -100, max: 100 }), { nil: null }), {
    minLength: 1,
    maxLength: 8,
  }),
});

/** The value a request gives a cell: its assignment, or the load value when it is not assigned. */
function valueAt(inputs: readonly InputAssignment[], cell: { sheet: string; address: string }, load: unknown): unknown {
  const hit = inputs.find((a) => a.sheet === cell.sheet && a.address === cell.address);
  return hit === undefined ? load : hit.value;
}

const numberAt = (inputs: readonly InputAssignment[], cell: { sheet: string; address: string }, load: number): number =>
  valueAt(inputs, cell, load) as number;

function sumOfInputs(inputs: readonly InputAssignment[], list: readonly { cell: { sheet: string; address: string }; load: number }[]): number {
  return list.reduce((acc, input) => acc + numberAt(inputs, input.cell, input.load), 0);
}

/** A clean answer computed from the request's inputs (PR #60 review round 1, should fix 4). */
function answerFor(binding: ResolvedBinding, clean: Clean, request: ScenarioRequest): CellResult[] {
  const inputs = request.inputs;
  switch (binding.kind) {
    case 'bounds': {
      const values = [binding.lower, binding.upper, (binding.lower + binding.upper) / 2];
      const start = values[clean.boundsPick] ?? binding.lower;
      const value = Math.min(binding.upper, Math.max(binding.lower, start + clean.slope * sumOfInputs(inputs, binding.inputs)));
      return [{ kind: 'value', value }];
    }
    case 'totals': {
      const moved = clean.slope * sumOfInputs(inputs, binding.inputs);
      const rows = binding.rows.map((_cell, i): number | null => {
        const answer = clean.rowAnswers[i % clean.rowAnswers.length] ?? null;
        // A real empty row stays empty, never 0.
        return answer === null ? null : answer + moved;
      });
      const sum = rows.reduce<number>((acc, v) => acc + (v ?? 0), 0);
      return [
        { kind: 'value', value: sum },
        ...rows.map((value): CellResult => ({ kind: 'value', value })),
      ];
    }
    case 'direction':
      return [{ kind: 'value', value: clean.constant + clean.slope * numberAt(inputs, binding.input.cell, binding.input.load) }];
    case 'offsetting':
      // Depends on X only, so each changed run equals the Reference at its X.
      return [{ kind: 'value', value: clean.constant + clean.slope * numberAt(inputs, binding.base.cell, binding.base.load) }];
    case 'resort': {
      const numbers = binding.block.cells
        .map((cell, i) => {
          const load = binding.block.loads[i];
          return valueAt(inputs, cell, load === undefined || load.type === 'error' ? undefined : load.value);
        })
        .filter((v): v is number => typeof v === 'number')
        .sort((a, b) => a - b);
      const sum = numbers.reduce((acc, v) => acc + v, 0);
      return [{ kind: 'value', value: clean.constant + clean.slope * sum }];
    }
  }
}

interface Sent {
  readonly request: ScenarioRequest;
  readonly results: readonly CellResult[];
}

class CleanPort implements ScenarioPort {
  readonly sent: Sent[] = [];
  private readonly answer: (request: ScenarioRequest) => CellResult[];

  constructor(answer: readonly CellResult[] | ((request: ScenarioRequest) => CellResult[])) {
    this.answer = typeof answer === 'function' ? answer : () => [...answer];
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    const results = structuredClone(this.answer(request));
    this.sent.push({ request: structuredClone(request), results: structuredClone(results) });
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

const firstValue = (sent: Sent): number | undefined => {
  const r = sent.results[0];
  return r !== undefined && r.kind === 'value' && (r.value === null || typeof r.value === 'number') ? (r.value ?? 0) : undefined;
};

/** The independent judge: true when the scenario is clean for the binding. */
function cleanByOracle(binding: ResolvedBinding, sent: Sent, all: readonly Sent[]): boolean {
  const values: number[] = [];
  for (const r of sent.results) {
    if (r.kind === 'cannotTest' || r.kind === 'error') return false;
    if (r.value !== null && typeof r.value !== 'number') return false;
    values.push(r.value ?? 0);
  }
  if (binding.kind === 'bounds') {
    const v = values[0];
    return v !== undefined && v >= binding.lower - 0.000001 && v <= binding.upper + 0.000001;
  }
  if (binding.kind === 'totals') {
    const [total, ...rows] = values;
    if (total === undefined) return false;
    return Math.abs(total - rows.reduce((a, b) => a + b, 0)) <= 0.000001;
  }
  const a = values[0];
  if (a === undefined) return false;
  if (binding.kind === 'direction') {
    // No run at a higher input answers lower than a run at a lower input (should fix 4).
    const x = numberAt(sent.request.inputs, binding.input.cell, binding.input.load);
    return all.every((other) => {
      const b = firstValue(other);
      const y = numberAt(other.request.inputs, binding.input.cell, binding.input.load);
      return b !== undefined && !(y < x && b > a) && !(y > x && b < a);
    });
  }
  if (binding.kind === 'offsetting') {
    // A changed run equals the Reference sent before it at the same X (should fix 4).
    const inputs = sent.request.inputs;
    if (inputs.length === 0) return true;
    const x = numberAt(inputs, binding.base.cell, binding.base.load);
    const r = numberAt(inputs, binding.rebooking, binding.rebookingLoad);
    if (r === 0) return true;
    const here = all.indexOf(sent);
    const reference = all
      .slice(0, here)
      .find(
        (other) =>
          other.request.inputs.length > 0 &&
          numberAt(other.request.inputs, binding.base.cell, binding.base.load) === x &&
          numberAt(other.request.inputs, binding.rebooking, binding.rebookingLoad) === 0,
      );
    return reference !== undefined && firstValue(reference) === a;
  }
  // Resort: the output never differs from the first run's output.
  const first = all[0];
  return first !== undefined && firstValue(first) === a;
}

// ---- The probe space, counted here (PR #60 review round 1, blocking 3) ----

const ENUM_LIMIT = 4000;

/** The distinct members of a grid: series, max, load and 0 when in range. Undefined unless halves. */
function gridOf(p: ResolvedProbe, extras: readonly number[], withZero: boolean): Set<number> | undefined {
  if (![p.min, p.max, p.resolution].every((v) => Number.isInteger(v * 2))) return undefined;
  const members = new Set<number>(extras);
  for (let k = 0; p.min + k * p.resolution <= p.max; k += 1) members.add(p.min + k * p.resolution);
  members.add(p.max);
  if (withZero && p.min <= 0 && p.max >= 0) members.add(0);
  return members;
}

function factorial(n: number): number {
  return n <= 1 ? 1 : n * factorial(n - 1);
}

type Slot = number | string | boolean;

function minMaxZero(p: ResolvedProbe): number[] {
  const values = [p.min, p.max];
  if (p.min <= 0 && p.max >= 0) values.push(0);
  return values.filter((v, i) => values.indexOf(v) === i);
}

function rank(slot: Slot): number {
  return typeof slot === 'number' ? 0 : typeof slot === 'string' ? 1 : 2;
}

function compareSlots(a: Slot, b: Slot): number {
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'string' && typeof b === 'string') {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return Number(a) - Number(b);
}

/**
 * The number of distinct required Probes other than the load scenario, in the order of
 * Requirement 7, criteria 6 to 8 (each Input_Cell at its min, max and 0, then all at min and all
 * at max; or the reversed, ascending and descending row orders), written here (should fix 2).
 */
function requiredSlotCount(binding: Exclude<ResolvedBinding, { kind: 'offsetting' }>): number {
  let loads: Slot[];
  const lists: Slot[][] = [];
  if (binding.kind === 'resort') {
    loads = binding.block.loads.map((c) => (c.type === 'error' ? c.code : c.value));
    const rows: Slot[][] = [];
    for (let i = 0; i < loads.length; i += binding.block.cols) rows.push(loads.slice(i, i + binding.block.cols));
    const first = (r: Slot[]): Slot => r[0] as Slot;
    lists.push(rows.slice().reverse().flat());
    lists.push(rows.slice().sort((a, b) => compareSlots(first(a), first(b))).flat());
    lists.push(rows.slice().sort((a, b) => compareSlots(first(b), first(a))).flat());
  } else {
    const inputs = binding.kind === 'direction' ? [binding.input] : binding.inputs;
    loads = inputs.map((i) => i.load);
    inputs.forEach((input, i) => {
      for (const v of minMaxZero(input.probe)) {
        const slots = loads.slice();
        slots[i] = v;
        lists.push(slots);
      }
    });
    if (binding.kind !== 'direction') {
      lists.push(inputs.map((i) => i.probe.min));
      lists.push(inputs.map((i) => i.probe.max));
    }
  }
  const keys = new Set(lists.map((l) => JSON.stringify(l)));
  keys.delete(JSON.stringify(loads));
  return keys.size;
}

/**
 * The probe scenarios other than the load one, when they are listed: when those left after the
 * load scenario and the required Probes are at most ENUM_LIMIT (Decision R7, "Small spaces";
 * PR #60 review round 2, should fix 2).
 */
function slotSpaceSize(binding: Exclude<ResolvedBinding, { kind: 'offsetting' }>): number | undefined {
  const required = requiredSlotCount(binding);
  if (binding.kind === 'resort') {
    const loads = binding.block.loads.map((c) => (c.type === 'error' ? c.code : c.value));
    const rows: string[] = [];
    for (let i = 0; i < loads.length; i += binding.block.cols) rows.push(JSON.stringify(loads.slice(i, i + binding.block.cols)));
    // Distinct orders of the rows: n! over the product of each repeated row's count factorial.
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row, (counts.get(row) ?? 0) + 1);
    let orders = factorial(rows.length);
    for (const c of counts.values()) orders /= factorial(c);
    return orders - 1 - required <= ENUM_LIMIT ? orders - 1 : undefined;
  }
  const inputs = binding.kind === 'direction' ? [binding.input] : binding.inputs;
  let product = 1;
  for (const input of inputs) {
    const grid = gridOf(input.probe, [input.load], true);
    if (grid === undefined) return undefined;
    product *= grid.size;
  }
  return product - 1 - required <= ENUM_LIMIT ? product - 1 : undefined;
}

// ---- Offsetting: pairs by cell identity, and the run count (PR #60 review round 2, blocking 1) ----

interface Pair {
  readonly x: number;
  readonly r: number;
}

const pairKey = (p: Pair): string => `${String(p.x)}|${String(p.r)}`;

/** The (X, R) of an Offsetting request, read by sheet and address; R is 0 for a Reference run. */
function pairOf(binding: Extract<ResolvedBinding, { kind: 'offsetting' }>, request: ScenarioRequest): Pair {
  const at = (cell: { sheet: string; address: string }): number => {
    const hits = request.inputs.filter((a) => a.sheet === cell.sheet && a.address === cell.address);
    expect(hits).toHaveLength(1);
    const value = hits[0]?.value;
    if (typeof value !== 'number') throw new Error(`no number at ${cell.sheet}!${cell.address}`);
    return value;
  };
  const x = at(binding.base.cell);
  const r = at(binding.rebooking);
  expect(at(binding.refund)).toBe(0 - r);
  return { x, r };
}

/** The required pairs in the order of Requirement 7, criterion 9: X outer, R inner, no repeat, no R of 0. */
function requiredPairsOf(binding: Extract<ResolvedBinding, { kind: 'offsetting' }>): Pair[] {
  const xs: number[] = [];
  for (const x of [binding.base.load, ...minMaxZero(binding.base.probe)]) if (!xs.includes(x)) xs.push(x);
  const rs: number[] = [];
  if (binding.loadDerived !== undefined) rs.push(binding.loadDerived);
  if (binding.refundAmount.min > 0) rs.push(binding.refundAmount.min);
  rs.push(binding.refundAmount.max);
  const pairs: Pair[] = [];
  for (const x of xs) {
    for (const r of rs) {
      if (r !== 0 && !pairs.some((p) => p.x === x && p.r === r)) pairs.push({ x, r });
    }
  }
  return pairs;
}

/**
 * The run count of a clean Offsetting check. The required pairs are walked as Decision R7
 * "Counting" says: a new X needs two runs (its Reference and the changed run), an X with a
 * Reference one. If the required part stops early, nothing else is sent. Otherwise the drawn
 * pairs are the rest of the space, listed when at most ENUM_LIMIT are left, in an order this file
 * does not know; the count is exact when they all fit or none needs a new Reference, and is
 * otherwise the budget or one less, one less only when an unsent pair is at an X with no Reference
 * sent.
 */
function expectOffsetCount(binding: Extract<ResolvedBinding, { kind: 'offsetting' }>, budget: number, runs: readonly Pair[]): void {
  const required = requiredPairsOf(binding);
  const referenced = new Set<number>();
  let used = 0;
  let complete = true;
  for (const pair of required) {
    const need = referenced.has(pair.x) ? 1 : 2;
    if (budget - used < need) {
      complete = false;
      break;
    }
    if (!referenced.has(pair.x)) {
      referenced.add(pair.x);
      used += 1;
    }
    used += 1;
  }
  expect(runs.length).toBeLessThanOrEqual(budget);
  if (!complete) {
    expect(runs).toHaveLength(used);
    return;
  }
  expect(runs.length).toBeGreaterThanOrEqual(used);
  const base = gridOf(binding.base.probe, [binding.base.load], true);
  const refund = gridOf(binding.refundAmount, binding.loadDerived === undefined ? [] : [binding.loadDerived], false);
  if (base === undefined || refund === undefined) return;
  refund.delete(0);
  if (base.size * refund.size - required.length > ENUM_LIMIT) return;
  const requiredKeys = new Set(required.map(pairKey));
  const drawn: Pair[] = [];
  for (const x of base) for (const r of refund) if (!requiredKeys.has(pairKey({ x, r }))) drawn.push({ x, r });
  const remaining = budget - used;
  const newXs = new Set(drawn.filter((p) => !referenced.has(p.x)).map((p) => p.x));
  const cost = drawn.length + newXs.size;
  if (cost <= remaining) {
    expect(runs).toHaveLength(used + cost);
  } else if (newXs.size === 0) {
    expect(runs).toHaveLength(budget);
  } else {
    expect(runs.length).toBeGreaterThanOrEqual(budget - 1);
    if (runs.length === budget - 1) {
      const sent = new Set(runs.map(pairKey));
      const withReference = new Set(runs.filter((p) => p.r === 0).map((p) => p.x));
      expect(drawn.some((p) => !sent.has(pairKey(p)) && !withReference.has(p.x))).toBe(true);
    }
  }
}

describe('Property 22: Holds is clean', () => {
  it('a rule over a function that never breaks is Holds, with every scenario clean', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbClean,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ({ index, spec }, clean, budget, cap) => {
          const validated = validateBinding(spec, index);
          if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
          const binding = validated.binding;
          const port = new CleanPort((request) => answerFor(binding, clean, request));
          const result = await checkRule(depsFor(port, index, { probeBudget: budget, narrowingCap: cap }), ruleOf(spec));
          if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

          const first = port.sent[0];
          if (first === undefined) throw new Error('no Baseline_Run was sent');
          // The Baseline_Run changes nothing.
          expect(first.request.inputs).toEqual([]);

          // The independent oracle finds every scenario sent clean.
          for (const sent of port.sent) expect(cleanByOracle(binding, sent, port.sent)).toBe(true);

          // So the rule Holds, and carries no other detail.
          expect(result.status).toBe('holds');
          expect(result.broken).toBeUndefined();
          expect(result.cantTest).toBeUndefined();
          expect(result.notRun).toBeUndefined();

          // The runs counted are the runs sent, and the probes stay inside the budget.
          expect(result.scenariosTried).toBe(port.sent.length);
          expect(port.sent.length - 1).toBeLessThanOrEqual(budget);
          if (budget === 0) expect(port.sent.length).toBe(1);

          // Every budgeted probe run is sent: exactly min(budget, size) for a listed space
          // (PR #60 review round 1, blocking 3).
          const runs = port.sent.length - 1;
          if (binding.kind === 'offsetting') {
            const pairs = port.sent.slice(1).map((s) => pairOf(binding, s.request));
            // Each (X, R) is sent once, a Reference being R = 0 (round 2, should fix 1).
            expect(new Set(pairs.map(pairKey)).size).toBe(pairs.length);
            expectOffsetCount(binding, budget, pairs);
          } else {
            const size = slotSpaceSize(binding);
            if (size !== undefined) expect(runs).toBe(Math.min(budget, size));
            // The required Probes come first, so a budget no larger than them is used whole.
            if (budget <= requiredSlotCount(binding)) expect(runs).toBe(budget);
          }

          // Nothing was narrowed: a clean rule has no break to narrow.
          expect(port.sent.length).toBe(result.scenariosTried);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('a Direction rule over a constant function holds with the Baseline_Run and its probes', async () => {
    const spec: RuleSpec = {
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } },
      watched: { sheet: 'Sheet1', address: 'B1' },
    };
    const index: CellIndex = (
      await import('../cellIndex')
    ).buildCellIndex({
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
    const port = new CleanPort([{ kind: 'value', value: 7 }]);
    const result = await checkRule(depsFor(port, index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(result.status).toBe('holds');
    expect(result.scenariosTried).toBe(6);
    expect(port.sent.length).toBe(6);
  });

  // A Direction output that rises with the input holds; a judge that calls any output change a
  // break would report this rule Broken (PR #60 review round 1, should fix 4).
  it('a Direction rule over a rising function holds with every budgeted probe, though its output changes', async () => {
    const spec: RuleSpec = {
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } },
      watched: { sheet: 'Sheet1', address: 'B1' },
    };
    const index: CellIndex = (await import('../cellIndex')).buildCellIndex({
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
    const port = new CleanPort((request) => [{ kind: 'value', value: 2 * numberAt(request.inputs, { sheet: 'Sheet1', address: 'A1' }, 5) }]);
    const result = await checkRule(depsFor(port, index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(result.status).toBe('holds');
    expect(result.scenariosTried).toBe(6);
    expect(new Set(port.sent.map((s) => firstValue(s))).size).toBeGreaterThan(1);
  });
});
