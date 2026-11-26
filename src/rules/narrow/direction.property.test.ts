/**
 * Feature: rules-check, Property 17: Bisection keeps the lower half and terminates
 * Validates: Requirements 10.2, 10.3, 10.9
 *
 * The oracle is a separate bisection written here over a plain list of outputs by grid index. The
 * grid is either 0 to 100 by 1 or 10 to 210 by 2, so an input value differs from its index and a
 * judge that confuses them fails (PR #59 review round 1, blocking 4). The generated tables use steps of
 * 0.0000004, so two steps stay within the tolerance (0.0000008) and three steps pass it
 * (0.0000012). That produces pairs where both halves break, one half breaks, or neither does.
 *
 * Limits: the table has 101 grid members and the cap is the default 2000, so the cap is not
 * reached here (the unit tests cover the cap), and the note is checked exactly so a false
 * capRanOut fails. Every middle output is a number.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { CheckContext } from '../check/context';
import { buildGrid } from '../probe/grid';
import { defaultCheckConfig } from '../types';
import { narrowPair } from './direction';
import type { DirectionBinding } from './direction';

const RUNS = 300;
const STEP = 0.0000004;
const TOLERANCE = 0.000001;

const bindingOf = (min: number, max: number, resolution: number): DirectionBinding => ({
  kind: 'direction',
  input: {
    cell: { sheet: 'S', address: 'A1' },
    load: min,
    probe: { min, max, resolution },
  },
  watched: { sheet: 'S', address: 'B1' },
});
const UNIT = bindingOf(0, 100, 1);
const EVEN = bindingOf(10, 210, 2);
type Grid = ReturnType<typeof buildGrid>;
const gridOf = (b: DirectionBinding): Grid => buildGrid(b.input.probe, b.input.load);

/** The input value at each grid index. */
function valuesOf(grid: Grid): number[] {
  const values: number[] = [];
  for (let i = 0n; i < grid.size; i += 1n) values.push(grid.at(i));
  return values;
}

/**
 * The expected input values, written from the range and not read from the grid: min + i x
 * resolution in doubles (PR #59 review round 2, should fix 3). The load is the min, so the grid
 * has no extra member.
 */
function listedValues(b: DirectionBinding): number[] {
  const { min, max, resolution } = b.input.probe;
  const values: number[] = [];
  for (let i = 0; min + i * resolution <= max; i += 1) values.push(min + i * resolution);
  return values;
}

function fnOf(values: readonly number[], outs: readonly number[]): SheetFunction {
  const rows = [];
  for (let i = 1; i < values.length; i += 1) {
    const result: CellResult = { kind: 'value', value: outs[i] as number };
    rows.push({ when: [{ sheet: 'S', address: 'A1', value: values[i] as number }], then: [result] as [CellResult] });
  }
  return { rows, otherwise: [{ kind: 'value', value: outs[0] as number }] };
}

function makeCtx(values: readonly number[], outs: readonly number[], cap = defaultCheckConfig.narrowingCap): { ctx: CheckContext; port: FakeScenarioPort } {
  const port = new FakeScenarioPort({ fn: fnOf(values, outs) });
  const ctx = new CheckContext(
    {
      port,
      index: buildCellIndex({
        fileName: 'x.xlsx',
        date1904: false,
        sheets: [],
        names: [],
        externalLinks: [],
      }),
      config: { ...defaultCheckConfig, narrowingCap: cap },
      clock: () => 0,
      yieldToPage: () => Promise.resolve(),
      untilNotLoading: () => Promise.resolve(),
      isLoading: () => false,
      isCurrent: () => true,
      isCheckCurrent: () => true,
      report: () => undefined,
      checkId: 1,
    },
    1,
    1,
  );
  return { ctx, port };
}

const drops = (hi: number, lo: number): boolean => hi - lo > TOLERANCE;

interface Oracle {
  readonly lo: number;
  readonly hi: number;
  readonly notNarrowed: boolean;
  readonly steps: readonly number[];
  /** The pair kept after each completed step, in order. */
  readonly kept: readonly (readonly [number, number])[];
}

/** Separate bisection over a list: try (lo, m) first, then (m, hi), else stop. */
function oracle(outs: readonly number[], a: number, b: number): Oracle {
  let lo = a;
  let hi = b;
  const steps: number[] = [];
  const kept: [number, number][] = [];
  while (hi - lo > 1) {
    const m = lo + Math.floor((hi - lo) / 2);
    steps.push(m);
    if (drops(outs[lo] as number, outs[m] as number)) hi = m;
    else if (drops(outs[m] as number, outs[hi] as number)) lo = m;
    else return { lo, hi, notNarrowed: true, steps, kept };
    kept.push([lo, hi]);
  }
  return { lo, hi, notNarrowed: false, steps, kept };
}

const arbCase = fc
  .record({
    binding: fc.constantFrom(UNIT, EVEN),
    base: fc.integer({ min: -50, max: 50 }),
    ks: fc.array(fc.integer({ min: -4, max: 4 }), { minLength: 101, maxLength: 101 }),
    a: fc.integer({ min: 0, max: 99 }),
    gap: fc.integer({ min: 1, max: 100 }),
  })
  .map(({ binding, base, ks, a, gap }) => {
    const b = Math.min(100, a + gap);
    const outs = ks.map((k) => base + k * STEP);
    return { binding, outs, a: Math.min(a, b - 1), b };
  })
  .filter(({ outs, a, b }) => drops(outs[a] as number, outs[b] as number));

/** Runs narrowPair on a pair of grid indexes and checks every request it sent. */
async function narrow(binding: DirectionBinding, outs: readonly number[], a: number, b: number, cap?: number) {
  const grid = gridOf(binding);
  const values = listedValues(binding);
  expect(valuesOf(grid)).toEqual(values);
  const { ctx, port } = makeCtx(values, outs, cap);
  const points = [
    { value: values[a] as number, out: outs[a] as number },
    { value: values[b] as number, out: outs[b] as number },
  ];
  const result = await narrowPair(ctx, grid, BigInt(a), BigInt(b), { binding, points });
  // Every run sets only the Input_Cell and asks only for the Watched_Cell (PR #59 review round 1,
  // should fix 2): the fake port answers by position, so a wrong address would go unseen.
  for (const r of port.log) {
    expect(r.inputs.map((i) => [i.sheet, i.address])).toEqual([['S', 'A1']]);
    expect(r.outputs).toEqual([{ sheet: 'S', address: 'B1' }]);
  }
  return { result, port, values };
}

describe('Property 17: Bisection keeps the lower half and terminates', () => {
  it('matches a separate bisection, halves the gap and ends in ceil(log2 g) steps', async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async ({ binding, outs, a, b }) => {
        const { result, port, values } = await narrow(binding, outs, a, b);
        const expected = oracle(outs, a, b);

        expect(result.kind).toBe('pair');
        if (result.kind !== 'pair') return;
        // The same pair as the oracle, so the lower half is tried first and kept when it breaks.
        expect(result.a).toBe(BigInt(expected.lo));
        expect(result.b).toBe(BigInt(expected.hi));
        expect(result.from).toBe(values[expected.lo]);
        expect(result.raised).toBe(values[expected.hi]);
        // The exact note, so a false capRanOut or noNarrowing fails (should fix 1).
        expect(result.note).toBe(expected.notNarrowed ? 'pairNotNarrowed' : undefined);
        // The runs sent are the oracle's middles, in the same order, as input values.
        expect(port.log.map((r) => r.inputs[0]?.value)).toEqual(expected.steps.map((m) => values[m]));
        // Terminates within ceil(log2 g) runs.
        const g = b - a;
        expect(port.log.length).toBeLessThanOrEqual(Math.ceil(Math.log2(g)));
        // Each completed step at least halves the gap (rounding up). A run that stops with
        // pairNotNarrowed sent one last middle that did not narrow, so that step is not counted.
        const completed = port.log.length - (expected.notNarrowed ? 1 : 0);
        expect(expected.kept).toHaveLength(completed);
        let bound = g;
        for (let i = 0; i < completed; i += 1) bound = Math.ceil(bound / 2);
        expect(expected.hi - expected.lo).toBeLessThanOrEqual(Math.max(1, bound));
        // The pair kept after each completed step: a cap of k runs stops with capRanOut on the pair
        // the oracle kept after step k, when another run was due (PR #59 review round 2, should fix 1).
        for (let k = 1; k < port.log.length; k += 1) {
          const [lo, hi] = expected.kept[k - 1] as readonly [number, number];
          const capped = await narrow(binding, outs, a, b, k);
          expect(capped.port.log).toHaveLength(k);
          expect(capped.result).toEqual({
            kind: 'pair',
            a: BigInt(lo),
            b: BigInt(hi),
            from: values[lo],
            raised: values[hi],
            outFrom: outs[lo],
            outRaised: outs[hi],
            note: 'capRanOut',
          });
        }
        // The reported pair is a Breaking_Pair of values that were run or given.
        expect(result.outFrom).toBe(outs[expected.lo]);
        expect(result.outRaised).toBe(outs[expected.hi]);
        expect(drops(result.outFrom, result.outRaised)).toBe(true);
        // Without a note the two members are adjacent.
        if (result.note === undefined) expect(expected.hi - expected.lo).toBe(1);
      }),
      { numRuns: RUNS },
    );
  });

  it('stops with pairNotNarrowed when each half drops by exactly the tolerance (10.3)', async () => {
    // Outputs 0.000002, 0.000001, 0: the whole pair drops by more than the tolerance, each half by
    // exactly 0.000001, which holds (PR #59 review round 1, should fix 1).
    const { result, port } = await narrow(bindingOf(0, 2, 1), [2 * TOLERANCE, TOLERANCE, 0], 0, 2);
    expect(result).toEqual({ kind: 'pair', a: 0n, b: 2n, from: 0, raised: 2, outFrom: 2 * TOLERANCE, outRaised: 0, note: 'pairNotNarrowed' });
    expect(port.log.map((r) => r.inputs[0]?.value)).toEqual([1]);
  });

  it('keeps grid positions apart when two members are the same double (10.2)', async () => {
    // From 2^53 to 2^53 + 2 by 1, the middle member rounds to 2^53, so the grid is [L, L, L + 2].
    // The middle output is already known, so no run is sent, and positions 1 and 2 are the
    // adjacent pair (PR #59 review round 1, blocking 4).
    const L = 2 ** 53;
    const binding = bindingOf(L, L + 2, 1);
    expect(valuesOf(gridOf(binding))).toEqual([L, L, L + 2]);
    const { result, port } = await narrow(binding, [2, 2, 0], 0, 2);
    expect(result).toEqual({ kind: 'pair', a: 1n, b: 2n, from: L, raised: L + 2, outFrom: 2, outRaised: 0 });
    expect(port.log).toHaveLength(0);
  });
});
