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
 *
 * Limits: the completeness check for Direction, Bounds and Totals uses `buildGrid` for the grid
 * sizes (checked by Property 9) and applies only when the product of the grid sizes is at most 60
 * and every grid has distinct members. The Offsetting_Pair_Pattern has no completeness check here.
 * The test runs `checkRule` through a fake port, not the real engine.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, InputAssignment, ScenarioRequest } from '../../model/results';
import { arbRule } from '../../testing/arbRules';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import { buildGrid } from '../probe/grid';
import type { CheckConfig, ResolvedBinding, ResolvedInput, ResolvedProbe, Rule, RuleSpec, Slot } from '../types';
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
  if (binding.kind === 'direction' || binding.kind === 'bounds' || binding.kind === 'totals') {
    const inputs = binding.kind === 'direction' ? [binding.input] : binding.inputs;
    let product = 1;
    for (const input of inputs) {
      const grid = buildGrid(input.probe, input.load);
      if (grid.size > 60n) return undefined;
      const size = Number(grid.size);
      const distinct = new Set<number>();
      for (let i = 0; i < size; i += 1) distinct.add(grid.at(BigInt(i)));
      if (distinct.size !== size) return undefined;
      product *= size;
      if (product > 60) return undefined;
    }
    return product - 1;
  }
  if (binding.kind === 'resort') {
    if (binding.block.rows > 6) return undefined;
    const rows = rowsOf(resortLoads(binding), binding.block.cols).map((r) => JSON.stringify(r));
    const keys = new Set(permutations(rows).map((p) => JSON.stringify(p)));
    return keys.size - 1;
  }
  return undefined;
}

// ---- Offsetting: the expected run sequence of the required pairs ----

function offsettingRequired(binding: Extract<ResolvedBinding, { kind: 'offsetting' }>, budget: number): ScenarioRequest['inputs'][] {
  const xs: number[] = [];
  for (const x of [binding.base.load, ...minMaxZero(binding.base.probe)]) if (!xs.includes(x)) xs.push(x);
  const rs: number[] = [];
  if (binding.loadDerived !== undefined) rs.push(binding.loadDerived);
  if (binding.refundAmount.min > 0) rs.push(binding.refundAmount.min);
  rs.push(binding.refundAmount.max);
  const pairs: { x: number; r: number }[] = [];
  for (const x of xs) {
    for (const r of rs) {
      if (r !== 0 && !pairs.some((p) => p.x === x && p.r === r)) pairs.push({ x, r });
    }
  }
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

const arbBudget = fc.integer({ min: 0, max: 50 });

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
        const keys = log.map((r) => JSON.stringify(r));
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
          expected.forEach((inputs, i) => expect(probes[i]?.inputs).toEqual(inputs));
        } else if (binding.kind === 'offsetting') {
          const expected = offsettingRequired(binding, budget);
          expect(probes.length).toBeGreaterThanOrEqual(expected.length);
          expected.forEach((inputs, i) => expect(probes[i]?.inputs).toEqual(inputs));
        }

        // A space that fits in the budget is tried completely, once each.
        const size = smallSpaceSize(binding);
        if (size !== undefined) expect(probes.length).toBe(Math.min(budget, size));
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
});
