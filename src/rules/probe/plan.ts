// The probe stream of a rule and the request builder (design "Scenarios and requests",
// Decision R7, requirement 7 criteria 1 to 5, requirement 8 criteria 2, 5 and 6).
// The stream gives the required Probes first, then Probes drawn from the scenario space, each
// scenario once, the load scenario never. `toRequest` turns one scenario into a ScenarioRequest.
// Pure, no DOM or React, no Math.random and no clock.

import type { InputAssignment, OutputCell, ScenarioRequest } from '../../model/results';
import type { ResolvedBinding, ResolvedCell, Scenario, Slot } from '../types';
import { makeRng, seedFromRule } from './prng';
import { requiredPairs, requiredScenarios } from './required';
import { DRAW_FACTOR, drawScenarios, spaceOf, type OffsetScenario } from './space';

/** A Probe: a scenario of slots, or an (X, R) pair for the Offsetting_Pair_Pattern. */
export type Probe = Scenario | OffsetScenario;

/** The Probes of one rule, in the order they are sent. It ends when the space is used up. */
export type ProbeStream = Generator<Probe, void, undefined>;

function slotsKey(slots: readonly Slot[]): string {
  return JSON.stringify(slots);
}

function pairKey(pair: OffsetScenario): string {
  return JSON.stringify([pair.x, pair.r]);
}

/**
 * The Probes of a resolved rule: the required Probes in the order of requirement 7, then drawn
 * Probes. `budget` is the rule's Probe_Budget: at most that many Probes are yielded, and at most
 * DRAW_FACTOR x `budget` draws are made (Decision R7). The stream is lazy, so for the Offsetting
 * pattern the caller checks its live balance before each send, counts each Reference run it
 * sends, and stops before an uncached X when fewer than two runs are left (Decision R7,
 * "Counting"; PR #46 review round 1, should fix 2). The load scenario and any scenario already
 * yielded are never yielded. The offsetting pair at the load values (X the Base_Cell load, R the
 * Load_Derived_Amount) is yielded: it is compared with its Reference, not with the Baseline_Run.
 */
export function* probeStream(binding: ResolvedBinding, budget: number): ProbeStream {
  if (budget <= 0) return;
  let count = 0;
  const space = spaceOf(binding);
  const rng = makeRng(seedFromRule(binding));

  if (space.kind === 'offset') {
    const used = new Set<string>();
    for (const pair of requiredPairs(binding)) {
      const key = pairKey(pair);
      if (used.has(key)) continue;
      used.add(key);
      yield pair;
      count += 1;
      if (count >= budget) return;
    }
    const options = { used: used.size, drawCap: DRAW_FACTOR * budget };
    for (const pair of drawScenarios(space.space, rng, budget - count, (key) => used.has(key), options)) {
      yield pair;
      count += 1;
    }
    return;
  }

  const used = new Set<string>();
  // The load scenario is the Baseline_Run and is never sent again.
  const loadKey = loadSlotsKey(binding);
  if (loadKey !== undefined) used.add(loadKey);
  for (const scenario of requiredScenarios(binding)) {
    const key = slotsKey(scenario.slots);
    if (used.has(key)) continue;
    used.add(key);
    yield scenario;
    count += 1;
    if (count >= budget) return;
  }
  const options = { used: used.size, drawCap: DRAW_FACTOR * budget };
  for (const scenario of drawScenarios(space.space, rng, budget - count, (key) => used.has(key), options)) {
    yield scenario;
    count += 1;
  }
}

function loadSlotsKey(binding: ResolvedBinding): string | undefined {
  switch (binding.kind) {
    case 'direction':
      return slotsKey([binding.input.load]);
    case 'bounds':
    case 'totals':
      return slotsKey(binding.inputs.map((input) => input.load));
    case 'resort':
      return slotsKey(
        binding.block.loads.map((constant) => (constant.type === 'error' ? constant.code : constant.value)),
      );
    case 'offsetting':
      return undefined;
  }
}

function assign(cell: ResolvedCell, value: Slot): InputAssignment {
  return { sheet: cell.sheet, address: cell.address, value };
}

function isSlotScenario(probe: Probe): probe is Scenario {
  return 'slots' in probe;
}

/**
 * The ScenarioRequest of one scenario. Only changed slots (not equal to the load value) become
 * Input_Assignments, at most one per cell. The offsetting pattern assigns all three cells: the
 * changed run assigns X, -R and +R. A pair with R equal to 0 is the Reference_Scenario and
 * assigns X, 0 and 0. A Resort scenario assigns the load value of the cell at the same position
 * in the permuted arrangement to each Sort_Block cell, so only constants of the block are assigned.
 * Throws a RangeError when the scenario shape does not fit the rule kind.
 */
export function toRequest(
  binding: ResolvedBinding,
  scenario: Probe,
  outputs: OutputCell[],
): ScenarioRequest {
  const inputs: InputAssignment[] = [];
  if (binding.kind === 'offsetting') {
    if (isSlotScenario(scenario)) throw new RangeError('An offsetting rule needs a pair');
    inputs.push(assign(binding.base.cell, scenario.x));
    // `0 - r` keeps the Reference_Scenario at +0, never -0.
    inputs.push(assign(binding.refund, 0 - scenario.r));
    inputs.push(assign(binding.rebooking, scenario.r));
    return { inputs, outputs };
  }
  if (!isSlotScenario(scenario)) throw new RangeError('This rule needs a scenario of slots');
  const cells: ResolvedCell[] =
    binding.kind === 'resort'
      ? binding.block.cells
      : binding.kind === 'direction'
        ? [binding.input.cell]
        : binding.inputs.map((input) => input.cell);
  cells.forEach((cell, i) => {
    const value = scenario.slots[i];
    if (value === undefined || value === scenario.ref[i]) return;
    inputs.push(assign(cell, value));
  });
  return { inputs, outputs };
}
