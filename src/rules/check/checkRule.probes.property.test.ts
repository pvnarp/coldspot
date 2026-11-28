/**
 * Feature: rules-check, Property 11: Probes never repeat and respect the budget and order
 * Validates: Requirements 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 7.9
 *
 * The oracle is the request log of the fake port and a required-order list written in this file
 * from the resolved rule (it does not import `required.ts` or `plan.ts`). The port answers so the
 * rule always holds (a number inside the bounds, a total equal to the sum of its rows, one for
 * the others), so no narrowing runs and every request after the first is a probe or a Reference run.
 *
 * Checks:
 * - every request of a rule is different from every other;
 * - probe runs plus Reference runs are at most the budget (the Baseline_Run is extra);
 * - the first requests after the Baseline_Run are the required Probes in the order of Requirement 7
 *   (for the Offsetting_Pair_Pattern with each Reference run just before the first changed run of
 *   its X, and the stop before an uncached X when fewer than two runs of budget remain);
 * - a space that fits in the budget is tried completely, once each (Direction, Bounds, Totals and
 *   Resort; the load scenario is the Baseline_Run and is not sent again);
 * - `scenariosTried` equals the runs sent, Baseline_Run included.
 * Assignments are compared as sets, by cell: no criterion orders the Input_Assignments of one
 * request, so `byCell` puts them in one fixed order before any comparison (PR #60 follow-up).
 *
 * Grids are listed here from the range (series, max, load, and 0 when in range; for the refund
 * amount the series, max and Load_Derived_Amount, never 0), in decimal arithmetic as the design's
 * `String(n)` decimals define them, without `buildGrid`. Every numeric value sent must be a member,
 * every Resort run a rearrangement of the load rows, and every Offsetting run a member X with
 * R = 0 or a member R. A space is counted in distinct values, so repeated grid doubles count once;
 * when the scenarios left after the load scenario and the required Probes are at most ENUM_LIMIT
 * (4,000), they are listed (Decision R7, "Small spaces"), so exactly min(budget, size) probes are
 * sent (PR #60 review round 1, blocking 3; round 2, should fix 2). For the Offsetting_Pair_Pattern
 * the run count is worked out from the required pairs and the space: exact when the required part
 * does not fit, when every drawn pair fits, or when no drawn pair needs a new X's Reference;
 * otherwise the budget or one less, and one less only when an unsent pair sits at an X with no
 * Reference yet (round 2, blocking 1). Offsetting assignments are read by sheet and address, not
 * by position (round 2, should fix 1).
 *
 * Limits: the test runs `checkRule` through a fake port, not the real engine. Drawn spaces above
 * ENUM_LIMIT are held only to the budget and to membership.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, InputAssignment, ScenarioRequest } from '../../model/results';
import { arbRule } from '../../testing/arbRules';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { validateBinding } from '../binding/validate';
import { buildCellIndex, type CellIndex } from '../cellIndex';
import type { CellModel, SheetModel } from '../../model/workbook';
import type { CheckConfig, InputListEntry, ResolvedBinding, ResolvedInput, ResolvedProbe, Rule, RuleSpec, Slot } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps } from './context';

const RUNS = 200;

function depsFor(port: FakeScenarioPort, index: CellIndex, config: CheckConfig): CheckDeps {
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
const num = (value: number): CellResult => ({ kind: 'value', value });

/** An answer under which the rule holds. */
function holdingFunction(binding: ResolvedBinding): SheetFunction {
  switch (binding.kind) {
    case 'bounds':
      return { rows: [], otherwise: [num(binding.lower)] };
    case 'totals':
      return { rows: [], otherwise: [num(binding.rows.length), ...binding.rows.map(() => num(1))] };
    default:
      return { rows: [], otherwise: [num(1)] };
  }
}

// ---- The oracle: required Probes, written separately ----

function minMaxZero(p: ResolvedProbe): number[] {
  const values = [p.min, p.max];
  if (p.min <= 0 && p.max >= 0) values.push(0);
  return values.filter((v, i) => values.indexOf(v) === i);
}

function dedupe(lists: Slot[][], load: readonly Slot[]): Slot[][] {
  const seen = new Set<string>([JSON.stringify(load)]);
  const out: Slot[][] = [];
  for (const list of lists) {
    const key = JSON.stringify(list);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(list);
  }
  return out;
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

function inputsRequired(inputs: readonly ResolvedInput[]): { loads: Slot[]; list: Slot[][] } {
  const loads: Slot[] = inputs.map((i) => i.load);
  const list: Slot[][] = [];
  inputs.forEach((input, i) => {
    for (const v of minMaxZero(input.probe)) {
      const slots = loads.slice();
      slots[i] = v;
      list.push(slots);
    }
  });
  list.push(inputs.map((i) => i.probe.min));
  list.push(inputs.map((i) => i.probe.max));
  return { loads, list: dedupe(list, loads) };
}

function rowsOf(loads: readonly Slot[], cols: number): Slot[][] {
  const rows: Slot[][] = [];
  for (let i = 0; i < loads.length; i += cols) rows.push(loads.slice(i, i + cols));
  return rows;
}

function resortLoads(binding: Extract<ResolvedBinding, { kind: 'resort' }>): Slot[] {
  return binding.block.loads.map((c) => (c.type === 'error' ? c.code : c.value));
}

function resortRequired(binding: Extract<ResolvedBinding, { kind: 'resort' }>): { loads: Slot[]; list: Slot[][] } {
  const loads = resortLoads(binding);
  const rows = rowsOf(loads, binding.block.cols);
  const first = (r: Slot[]): Slot => r[0] as Slot;
  const reversed = rows.slice().reverse();
  const ascending = rows.slice().sort((a, b) => compareSlots(first(a), first(b)));
  const descending = rows.slice().sort((a, b) => compareSlots(first(b), first(a)));
  return { loads, list: dedupe([reversed, ascending, descending].map((o) => o.flat()), loads) };
}

const cellKey = (a: { sheet: string; address: string }): string => `${a.sheet.toLowerCase()}!${a.address}`;

/** The assignments of one request in a fixed cell order, so that their order never matters. */
function byCell(inputs: readonly InputAssignment[]): InputAssignment[] {
  return [...inputs].sort((a, b) => (cellKey(a) < cellKey(b) ? -1 : cellKey(a) > cellKey(b) ? 1 : 0));
}

/** A request as a key: its assignments by cell, then its outputs in order. */
const requestKey = (r: ScenarioRequest): string => JSON.stringify({ inputs: byCell(r.inputs), outputs: r.outputs });

function assignmentsOf(cells: readonly { sheet: string; address: string }[], slots: readonly Slot[], loads: readonly Slot[]): InputAssignment[] {
  const out: InputAssignment[] = [];
  cells.forEach((cell, i) => {
    const value = slots[i];
    if (value === undefined || value === loads[i]) return;
    out.push({ sheet: cell.sheet, address: cell.address, value });
  });
  return out;
}

/** The scenario kinds that run slots: the cells, the load values and the required list. */
function slotPlan(binding: ResolvedBinding):
  | { cells: { sheet: string; address: string }[]; loads: Slot[]; list: Slot[][] }
  | undefined {
  switch (binding.kind) {
    case 'direction': {
      const loads: Slot[] = [binding.input.load];
      return {
        cells: [binding.input.cell],
        loads,
        list: dedupe(minMaxZero(binding.input.probe).map((v): Slot[] => [v]), loads),
      };
    }
    case 'bounds':
    case 'totals': {
      const { loads, list } = inputsRequired(binding.inputs);
      return { cells: binding.inputs.map((i) => i.cell), loads, list };
    }
    case 'resort': {
      const { loads, list } = resortRequired(binding);
      return { cells: binding.block.cells, loads, list };
    }
    case 'offsetting':
      return undefined;
  }
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  items.forEach((item, i) => {
    const rest = items.filter((_u, j) => j !== i);
    for (const p of permutations(rest)) out.push([item, ...p]);
  });
  return out;
}

/** The number of distinct scenarios other than the load one, when the space is small enough to count. */
function smallSpaceSize(binding: ResolvedBinding): number | undefined {
  if (binding.kind === 'resort') {
    if (binding.block.rows > 6) return undefined;
    const rows = rowsOf(resortLoads(binding), binding.block.cols).map((r) => JSON.stringify(r));
    const keys = new Set(permutations(rows).map((p) => JSON.stringify(p)));
    return keys.size - 1;
  }
  return undefined;
}

// ---- Grid members, listed from the range (PR #60 review round 1, blocking 3) ----

const ENUM_LIMIT = 4000;

/** A finite double as an exact decimal: digits x 10^-scale. */
function decimalOf(n: number): { int: bigint; scale: number } {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(n));
  if (m === null) throw new Error(`not a finite decimal: ${String(n)}`);
  const frac = m[3] ?? '';
  let scale = frac.length - Number(m[4] ?? '0');
  let int = BigInt(`${m[2] ?? '0'}${frac}`);
  if (scale < 0) {
    int *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { int: m[1] === '-' ? -int : int, scale };
}

function rescaled(d: { int: bigint; scale: number }, scale: number): bigint {
  return d.int * 10n ** BigInt(scale - d.scale);
}

function decimalText(int: bigint, scale: number): number {
  const negative = int < 0n;
  const digits = (negative ? -int : int).toString().padStart(scale + 1, '0');
  const text = scale === 0 ? digits : `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
  return Number(negative ? `-${text}` : text);
}

/** The series of a range as doubles, or undefined when it has more than `limit` points. */
function seriesOf(p: ResolvedProbe, limit: number): number[] | undefined {
  const scale = Math.max(...[p.min, p.max, p.resolution].map((v) => decimalOf(v).scale));
  const min = rescaled(decimalOf(p.min), scale);
  const max = rescaled(decimalOf(p.max), scale);
  const res = rescaled(decimalOf(p.resolution), scale);
  const out: number[] = [];
  for (let v = min; v <= max; v += res) {
    if (out.length >= limit) return undefined;
    out.push(decimalText(v, scale));
  }
  return out;
}

/** The distinct members of an Input_Cell grid: series, max, load, and 0 when it lies in the range. */
function gridMembers(p: ResolvedProbe, load: number): Set<number> | undefined {
  const series = seriesOf(p, 100000);
  if (series === undefined) return undefined;
  const members = new Set<number>([...series, p.max, load]);
  if (p.min <= 0 && p.max >= 0) members.add(0);
  return members;
}

/** The distinct members of the refund-amount grid: series, max and loadDerived, never 0. */
function refundMembers(p: ResolvedProbe, loadDerived: number | undefined): Set<number> | undefined {
  const series = seriesOf(p, 100000);
  if (series === undefined) return undefined;
  const members = new Set<number>([...series, p.max]);
  if (loadDerived !== undefined) members.add(loadDerived);
  members.delete(0);
  return members;
}

/** The slot values a request sets, starting from the load values. */
function slotsOf(request: ScenarioRequest, cells: readonly { sheet: string; address: string }[], loads: readonly Slot[]): Slot[] {
  return cells.map((cell, i) => {
    const hit = request.inputs.find((a) => a.sheet === cell.sheet && a.address === cell.address);
    return (hit === undefined ? loads[i] : hit.value) as Slot;
  });
}

/**
 * Every probe sent is a member of its space. Returns the distinct scenarios other than the load
 * one when they are listed: when those left after the load scenario and the `required` distinct
 * required Probes are at most ENUM_LIMIT (Decision R7, "Small spaces"; PR #60 review round 2,
 * should fix 2).
 */
function checkMembersAndSize(binding: ResolvedBinding, probes: readonly ScenarioRequest[], required: number): number | undefined {
  if (binding.kind === 'direction' || binding.kind === 'bounds' || binding.kind === 'totals') {
    const inputs = binding.kind === 'direction' ? [binding.input] : binding.inputs;
    const grids = inputs.map((input) => gridMembers(input.probe, input.load));
    const cells = inputs.map((input) => input.cell);
    const loads = inputs.map((input) => input.load);
    const seen = new Set<string>([JSON.stringify(loads)]);
    for (const request of probes) {
      const slots = slotsOf(request, cells, loads);
      slots.forEach((slot, i) => {
        const grid = grids[i];
        if (grid !== undefined) expect(grid.has(slot as number)).toBe(true);
      });
      // A distinct scenario, never the load one.
      const key = JSON.stringify(slots);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    let product = 1;
    for (const grid of grids) {
      if (grid === undefined) return undefined;
      product *= grid.size;
    }
    return product - 1 - required <= ENUM_LIMIT ? product - 1 : undefined;
  }
  if (binding.kind === 'resort') {
    const loads = resortLoads(binding);
    const sorted = (rows: Slot[][]): string => JSON.stringify(rows.map((r) => JSON.stringify(r)).sort());
    const loadRows = sorted(rowsOf(loads, binding.block.cols));
    for (const request of probes) {
      // Only the block's own rows, moved.
      expect(sorted(rowsOf(slotsOf(request, binding.block.cells, loads), binding.block.cols))).toBe(loadRows);
    }
    return smallSpaceSize(binding);
  }
  const base = gridMembers(binding.base.probe, binding.base.load);
  const refund = refundMembers(binding.refundAmount, binding.loadDerived);
  // Each (X, R) is sent once, a Reference being R = 0 (PR #60 review round 2, should fix 1).
  const pairKeys = new Set<string>();
  for (const request of probes) {
    const { x, r } = pairOf(binding, request);
    if (base !== undefined) expect(base.has(x)).toBe(true);
    if (r !== 0 && refund !== undefined) expect(refund.has(r)).toBe(true);
    const key = pairKey({ x, r });
    expect(pairKeys.has(key)).toBe(false);
    pairKeys.add(key);
  }
  return undefined;
}

// ---- Offsetting: pairs by cell identity, and the run count (PR #60 review round 2) ----

interface Pair {
  readonly x: number;
  readonly r: number;
}

const pairKey = (p: Pair): string => `${String(p.x)}|${String(p.r)}`;

/**
 * The (X, R) of an Offsetting request, each value read by its cell's sheet and address, never by
 * position; R is 0 for a Reference run (should fix 1).
 */
function pairOf(binding: Extract<ResolvedBinding, { kind: 'offsetting' }>, request: ScenarioRequest): Pair {
  expect(request.inputs).toHaveLength(3);
  const at = (cell: { sheet: string; address: string }): number => {
    const hits = request.inputs.filter((a) => a.sheet === cell.sheet && a.address === cell.address);
    expect(hits).toHaveLength(1);
    const value = hits[0]?.value;
    if (typeof value !== 'number') throw new Error(`no number at ${cell.sheet}!${cell.address}`);
    return value;
  };
  const x = at(binding.base.cell);
  const refund = at(binding.refund);
  const r = at(binding.rebooking);
  expect(refund).toBe(0 - r);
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
 * The run count of a clean Offsetting check (round 2, blocking 1). The required pairs are walked
 * as Decision R7 "Counting" says: a new X needs two runs (its Reference and the changed run), an
 * X with a Reference one. If the required part stops early, nothing else is sent. Otherwise the
 * drawn pairs are the rest of the space, listed when at most ENUM_LIMIT are left, in an order
 * this file does not know; the count is exact when they all fit or none needs a new Reference,
 * and is otherwise the budget or one less, one less only when an unsent pair is at an X with no
 * Reference sent.
 */
function expectOffsetCount(
  binding: Extract<ResolvedBinding, { kind: 'offsetting' }>,
  budget: number,
  runs: readonly Pair[],
  base: ReadonlySet<number> | undefined,
  refund: ReadonlySet<number> | undefined,
): void {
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
  if (base === undefined || refund === undefined) return;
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

// ---- Offsetting: the expected run sequence of the required pairs ----

function offsettingRequired(binding: Extract<ResolvedBinding, { kind: 'offsetting' }>, budget: number): ScenarioRequest['inputs'][] {
  const pairs = requiredPairsOf(binding);
  const make = (x: number, r: number): InputAssignment[] => [
    { sheet: binding.base.cell.sheet, address: binding.base.cell.address, value: x },
    { sheet: binding.refund.sheet, address: binding.refund.address, value: 0 - r },
    { sheet: binding.rebooking.sheet, address: binding.rebooking.address, value: r },
  ];
  const out: InputAssignment[][] = [];
  const seenX = new Set<number>();
  let used = 0;
  for (const pair of pairs.slice(0, budget)) {
    if (!seenX.has(pair.x)) {
      if (budget - used < 2) break;
      seenX.add(pair.x);
      out.push(make(pair.x, 0));
      used += 1;
    } else if (budget - used < 1) {
      break;
    }
    out.push(make(pair.x, pair.r));
    used += 1;
  }
  return out;
}

// Budgets of 0, 1 and 2 are drawn on purpose (PR #60 review round 1, blocking 3).
const arbBudget = fc.oneof(fc.constantFrom(0, 1, 2), fc.integer({ min: 0, max: 50 }));

describe('Property 11: Probes never repeat and respect the budget and order', () => {
  it('requests are different, within the budget, in the required order, complete for small spaces and counted', async () => {
    await fc.assert(
      fc.asyncProperty(arbRule, arbBudget, async ({ index, spec }, budget) => {
        const validated = validateBinding(spec, index);
        if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
        const binding = validated.binding;
        const port = new FakeScenarioPort({ fn: holdingFunction(binding) });
        const config: CheckConfig = { probeBudget: budget, narrowingCap: budget };
        const result = await checkRule(depsFor(port, index, config), ruleOf(spec));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
        expect(result.status).toBe('holds');

        const log = port.log;
        const probes = log.slice(1);

        // Pairwise different requests (the Baseline_Run included).
        const keys = log.map(requestKey);
        expect(new Set(keys).size).toBe(keys.length);

        // The budget, and the count of runs sent.
        expect(probes.length).toBeLessThanOrEqual(budget);
        expect(result.scenariosTried).toBe(log.length);
        expect(log[0]?.inputs).toEqual([]);

        // Required order.
        const plan = slotPlan(binding);
        if (plan !== undefined) {
          const expected = plan.list.slice(0, budget).map((slots) => assignmentsOf(plan.cells, slots, plan.loads));
          expect(probes.length).toBeGreaterThanOrEqual(expected.length);
          expected.forEach((inputs, i) => expect(byCell(probes[i]?.inputs ?? [])).toEqual(byCell(inputs)));
        } else if (binding.kind === 'offsetting') {
          const expected = offsettingRequired(binding, budget);
          expect(probes.length).toBeGreaterThanOrEqual(expected.length);
          expected.forEach((inputs, i) => expect(byCell(probes[i]?.inputs ?? [])).toEqual(byCell(inputs)));
        }

        // Every probe is a member of its space. A listed space is tried completely when it fits,
        // and otherwise uses the whole budget (PR #60 review round 1, blocking 3).
        const size = checkMembersAndSize(binding, probes, plan?.list.length ?? 0);
        if (size !== undefined) expect(probes.length).toBe(Math.min(budget, size));
        if (binding.kind === 'offsetting') {
          // Budget 1 fits neither a Reference with its changed run nor any probe.
          if (budget === 1) expect(probes).toHaveLength(0);
          const runs = probes.map((request) => pairOf(binding, request));
          const base = gridMembers(binding.base.probe, binding.base.load);
          const refund = refundMembers(binding.refundAmount, binding.loadDerived);
          expectOffsetCount(binding, budget, runs, base, refund);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('a budget of 0 sends only the Baseline_Run', async () => {
    await fc.assert(
      fc.asyncProperty(arbRule, async ({ index, spec }) => {
        const validated = validateBinding(spec, index);
        if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
        const port = new FakeScenarioPort({ fn: holdingFunction(validated.binding) });
        const result = await checkRule(depsFor(port, index, { probeBudget: 0, narrowingCap: 0 }), ruleOf(spec));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
        expect(port.log).toHaveLength(1);
        expect(result.scenariosTried).toBe(1);
      }),
      { numRuns: RUNS },
    );
  });

  // One X (the Base_Cell range is the load alone) and refund amounts 1, 2 and 3 with no
  // Load_Derived_Amount: the Reference, the required R values 1 (min) and 3 (max), then the one
  // drawn pair, 2. The space is then used up (PR #60 review round 1, blocking 3).
  const oneX: RuleSpec = {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: { sheet: 'Sheet1', address: 'D1' },
    base: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 5, max: 5, resolution: 1 } },
    refund: { sheet: 'Sheet1', address: 'B1' },
    rebooking: { sheet: 'Sheet1', address: 'C1' },
    refundAmount: { min: 1, max: 3, resolution: 1 },
  };
  const oneXIndex = buildCellIndex({
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } },
          { address: 'B1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'C1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  });
  const shape = (r: ScenarioRequest): string =>
    r.inputs.length === 0 ? 'none' : byCell(r.inputs).map((a) => String(a.value)).join(',');
  const constant: SheetFunction = { rows: [], otherwise: [{ kind: 'value', value: 1 }] };

  it.each([
    [5, ['none', '5,0,0', '5,-1,1', '5,-3,3', '5,-2,2']],
    [4, ['none', '5,0,0', '5,-1,1', '5,-3,3', '5,-2,2']],
    [3, ['none', '5,0,0', '5,-1,1', '5,-3,3']],
    [2, ['none', '5,0,0', '5,-1,1']],
    // Budget 1 fits neither a Reference with its changed run nor any probe.
    [1, ['none']],
  ])('an Offsetting rule with one X and refunds 1 to 3 at budget %i sends the whole space in order', async (budget, expected) => {
    const port = new FakeScenarioPort({ fn: constant });
    const result = await checkRule(depsFor(port, oneXIndex, { probeBudget: budget, narrowingCap: budget }), ruleOf(oneX));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(port.log.map(shape)).toEqual(expected);
    expect(result.scenariosTried).toBe(expected.length);
  });

  // Two X (0 and 1, load 0) and refund amounts 1 to 3 with no Load_Derived_Amount. The required
  // part is the Reference and R 1 and 3 at each X: six runs. Both drawn pairs (X, 2) are at an X
  // with a Reference, so budget 7 sends exactly seven; at budget 4 the second X's Reference does
  // not fit with its changed run, so the check stops at three, with no drawn run at the first X
  // (PR #60 review round 2, blocking 1).
  const twoX: RuleSpec = { ...oneX, base: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 1, resolution: 1 } } };
  const twoXIndex = buildCellIndex({
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'B1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'C1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  });
  const twoXRequired = ['none', '0,0,0', '0,-1,1', '0,-3,3', '1,0,0', '1,-1,1', '1,-3,3'];

  it('an Offsetting rule with two X sends exactly seven runs at budget 7, the last a drawn pair', async () => {
    const port = new FakeScenarioPort({ fn: constant });
    const result = await checkRule(depsFor(port, twoXIndex, { probeBudget: 7, narrowingCap: 7 }), ruleOf(twoX));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    const shapes = port.log.map(shape);
    expect(shapes).toHaveLength(8);
    expect(shapes.slice(0, 7)).toEqual(twoXRequired);
    expect(['0,-2,2', '1,-2,2']).toContain(shapes[7]);
    expect(result.scenariosTried).toBe(8);
  });

  it('an Offsetting rule with two X stops at three runs at budget 4', async () => {
    const port = new FakeScenarioPort({ fn: constant });
    const result = await checkRule(depsFor(port, twoXIndex, { probeBudget: 4, narrowingCap: 4 }), ruleOf(twoX));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(port.log.map(shape)).toEqual(twoXRequired.slice(0, 4));
    expect(result.scenariosTried).toBe(4);
  });

  // Several X (load 0, so the middle X are not required and their pairs are drawn) and refunds 1
  // to 3 or 4. The full order comes from a run whose budget fits the whole space. For each smaller
  // budget the run must be that order cut where the Decision R7 walk stops: at the first pair that
  // does not fit, a new X costing two. A walk that skipped a new X that does not fit and went on
  // to a later pair at an old X must differ for at least one rule and budget (PR #60 round 2
  // mutant R2B1). The oracle assumes the stream for a budget is a prefix of the full stream.
  it('an Offsetting rule with drawn X stops at the first pair that does not fit', async () => {
    let differs = 0;
    for (const baseMax of [2, 3, 4]) {
      for (const refundMax of [3, 4]) {
        const spec: RuleSpec = {
          ...oneX,
          base: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: baseMax, resolution: 1 } },
          refundAmount: { min: 1, max: refundMax, resolution: 1 },
        };
        const full = new FakeScenarioPort({ fn: constant });
        await checkRule(depsFor(full, twoXIndex, { probeBudget: 1000, narrowingCap: 0 }), ruleOf(spec));
        const pairs = full.log
          .slice(1)
          .map(shape)
          .filter((s) => !s.endsWith(',0,0'));
        expect(pairs).toHaveLength((baseMax + 1) * refundMax);
        const walk = (budget: number, skip: boolean): string[] => {
          const out = ['none'];
          const referenced = new Set<string>();
          let used = 0;
          for (const pair of pairs) {
            const x = pair.split(',')[0] as string;
            const need = referenced.has(x) ? 1 : 2;
            if (budget - used < need) {
              if (skip) continue;
              break;
            }
            if (!referenced.has(x)) {
              referenced.add(x);
              out.push(`${x},0,0`);
            }
            out.push(pair);
            used += need;
          }
          return out;
        };
        for (let budget = 6; budget < pairs.length + baseMax + 1; budget += 1) {
          const port = new FakeScenarioPort({ fn: constant });
          await checkRule(depsFor(port, twoXIndex, { probeBudget: budget, narrowingCap: 0 }), ruleOf(spec));
          expect(port.log.map(shape)).toEqual(walk(budget, false));
          if (walk(budget, true).length !== walk(budget, false).length) differs += 1;
        }
      }
    }
    expect(differs).toBeGreaterThan(0);
  });

  // Base, refund and rebooking at A1 on three sheets: every value is read by its sheet, so a run
  // that put the refund on the rebooking's sheet fails (PR #60 review round 2, should fix 1).
  it('an Offsetting rule with its cells on three sheets at one address sends each pair by cell identity', async () => {
    const spec: RuleSpec = {
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: { sheet: 'Sheet1', address: 'D1' },
      base: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 5, max: 5, resolution: 1 } },
      refund: { sheet: 'Sheet2', address: 'A1' },
      rebooking: { sheet: 'Sheet3', address: 'A1' },
      refundAmount: { min: 1, max: 3, resolution: 1 },
    };
    const sheet = (name: string, cells: CellModel[]): SheetModel => ({ name, visibility: 'visible', cells });
    const index = buildCellIndex({
      fileName: 'test.xlsx',
      date1904: false,
      sheets: [
        sheet('Sheet1', [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } },
          { address: 'D1', kind: 'formula', formula: 'A1+Sheet2!A1+Sheet3!A1' },
        ]),
        sheet('Sheet2', [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 0 } }]),
        sheet('Sheet3', [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 0 } }]),
      ],
      names: [],
      externalLinks: [],
    });
    const port = new FakeScenarioPort({ fn: constant });
    const result = await checkRule(depsFor(port, index, { probeBudget: 10, narrowingCap: 10 }), ruleOf(spec));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(result.status).toBe('holds');
    const valueAt = (request: ScenarioRequest, sheetName: string): unknown =>
      request.inputs.find((a) => a.sheet === sheetName && a.address === 'A1')?.value;
    const pairs = port.log.slice(1).map((request) => {
      expect(request.inputs).toHaveLength(3);
      expect(valueAt(request, 'Sheet1')).toBe(5);
      const r = valueAt(request, 'Sheet3') as number;
      expect(valueAt(request, 'Sheet2')).toBe(0 - r);
      return r;
    });
    expect(pairs).toEqual([0, 1, 3, 2]);
  });

  // Three Bounds inputs with grids of 23, 29 and 6 members, every load at its minimum of 0: 4,002
  // scenarios. The required Probes are each maximum alone and all maxima, four, so 3,997 are left,
  // within ENUM_LIMIT, and are listed: budget 30 sends exactly 30 probes (Decision R7, "Small
  // spaces"; PR #60 review round 2, should fix 2).
  it('a space just above ENUM_LIMIT whose rest after the required Probes is listed uses the whole budget', async () => {
    const entry = (address: string, max: number): InputListEntry => ({
      target: { sheet: 'Sheet1', range: address },
      probe: { min: 0, max, resolution: 1 },
    });
    const spec: RuleSpec = {
      kind: 'bounds',
      watched: { sheet: 'Sheet1', address: 'D1' },
      lower: 0,
      upper: 100,
      inputs: [entry('A1', 22), entry('B1', 28), entry('C1', 5)],
    };
    const index = buildCellIndex({
      fileName: 'test.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'Sheet1',
          visibility: 'visible',
          cells: [
            { address: 'A1', kind: 'constant', value: { type: 'number', value: 0 } },
            { address: 'B1', kind: 'constant', value: { type: 'number', value: 0 } },
            { address: 'C1', kind: 'constant', value: { type: 'number', value: 0 } },
            { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' },
          ],
        },
      ],
      names: [],
      externalLinks: [],
    });
    const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [num(50)] } });
    const result = await checkRule(depsFor(port, index, { probeBudget: 30, narrowingCap: 30 }), ruleOf(spec));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(result.status).toBe('holds');
    expect(port.log).toHaveLength(31);
    expect(new Set(port.log.map(requestKey)).size).toBe(31);
    expect(port.log.slice(1, 5).map(shape)).toEqual(['22', '28', '5', '22,28,5']);
  });
});
