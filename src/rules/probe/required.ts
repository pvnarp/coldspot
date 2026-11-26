// Required Probes of each rule kind, in the exact orders of requirement 7, criteria 6 to 9.
// Pure, no DOM or React, no clock and no random numbers. Every list leaves out the load scenario
// (the Baseline_Run covered it) and any scenario already listed.

import { compareValues } from '../../engine/lookup/order';
import type { ResolvedBinding, ResolvedInput, ResolvedProbe, Scenario, Slot } from '../types';
import type { OffsetScenario } from './space';

// The design lets src/rules import only compareValues from the order module, so the value type
// is read from its signature.
type SortValue = Parameters<typeof compareValues>[0];

function slotsKey(slots: readonly Slot[]): string {
  return JSON.stringify(slots);
}

/** Min, max, and 0 when it lies in the range, in that order, without repeats. */
function minMaxZero(probe: ResolvedProbe): number[] {
  const values = [probe.min, probe.max];
  if (probe.min <= 0 && probe.max >= 0) values.push(0);
  return values.filter((v, i) => values.indexOf(v) === i);
}

/** Collects scenarios in order, leaving out the load scenario and repeats. */
function collector(ref: readonly Slot[]): { add(slots: readonly Slot[]): void; result(): Scenario[] } {
  const seen = new Set<string>([slotsKey(ref)]);
  const out: Scenario[] = [];
  return {
    add(slots: readonly Slot[]): void {
      const key = slotsKey(slots);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ slots, ref });
    },
    result: () => out,
  };
}

/** Direction: min, max, and zero when in range, with the load value skipped. */
function directionRequired(input: ResolvedInput): Scenario[] {
  const c = collector([input.load]);
  for (const v of minMaxZero(input.probe)) c.add([v]);
  return c.result();
}

/** Bounds and Totals: each cell's min, max and zero with the others at load, then all min, then all max. */
function inputsRequired(inputs: readonly ResolvedInput[]): Scenario[] {
  const loads: Slot[] = inputs.map((input) => input.load);
  const c = collector(loads);
  inputs.forEach((input, i) => {
    for (const v of minMaxZero(input.probe)) {
      const slots = loads.slice();
      slots[i] = v;
      c.add(slots);
    }
  });
  c.add(inputs.map((input) => input.probe.min));
  c.add(inputs.map((input) => input.probe.max));
  return c.result();
}

function sortValueOf(slot: Slot): SortValue {
  if (typeof slot === 'number') return { t: 'number', v: slot };
  if (typeof slot === 'boolean') return { t: 'boolean', v: slot };
  return { t: 'text', v: slot };
}

/** Resort: reversed rows, ascending by first column, descending by first column. */
function resortRequired(rows: number, cols: number, loads: readonly Slot[]): Scenario[] {
  const rowOf = (r: number): Slot[] => loads.slice(r * cols, (r + 1) * cols);
  const indexes = Array.from({ length: rows }, (_unused, i) => i);
  const first = (r: number): SortValue => sortValueOf(loads[r * cols] as Slot);
  // Array.prototype.sort is stable, so equal keys keep their load order.
  const ascending = indexes.slice().sort((a, b) => compareValues(first(a), first(b)));
  const descending = indexes.slice().sort((a, b) => compareValues(first(b), first(a)));
  const orders = [indexes.slice().reverse(), ascending, descending];
  const c = collector(loads);
  for (const order of orders) c.add(order.flatMap(rowOf));
  return c.result();
}

/**
 * The required Probes of a rule that runs scenarios of slots (every kind except the
 * Offsetting_Pair_Pattern), in the order of requirement 7, criteria 6 to 8.
 */
export function requiredScenarios(binding: ResolvedBinding): Scenario[] {
  switch (binding.kind) {
    case 'direction':
      return directionRequired(binding.input);
    case 'bounds':
    case 'totals':
      return inputsRequired(binding.inputs);
    case 'resort':
      return resortRequired(
        binding.block.rows,
        binding.block.cols,
        // The validator rejects error constants, so the code branch only keeps the type total.
        binding.block.loads.map((constant) => (constant.type === 'error' ? constant.code : constant.value)),
      );
    case 'offsetting':
      return [];
  }
}

/**
 * The required pairs (X, R) of the Offsetting_Pair_Pattern (requirement 7, criterion 9):
 * X from the load value, min, max and zero when in range; for each X, R from the
 * Load_Derived_Amount when it exists, the refund min when above 0, and the refund max.
 * Repeats and any R equal to 0 are left out.
 */
export function requiredPairs(binding: ResolvedBinding): OffsetScenario[] {
  if (binding.kind !== 'offsetting') return [];
  const xs = [binding.base.load, ...minMaxZero(binding.base.probe)];
  const rs: number[] = [];
  if (binding.loadDerived !== undefined) rs.push(binding.loadDerived);
  if (binding.refundAmount.min > 0) rs.push(binding.refundAmount.min);
  rs.push(binding.refundAmount.max);
  const seenX = new Set<number>();
  const seen = new Set<string>();
  const out: OffsetScenario[] = [];
  for (const x of xs) {
    if (seenX.has(x)) continue;
    seenX.add(x);
    for (const r of rs) {
      const key = JSON.stringify([x, r]);
      if (r === 0 || seen.has(key)) continue;
      seen.add(key);
      out.push({ x, r });
    }
  }
  return out;
}
