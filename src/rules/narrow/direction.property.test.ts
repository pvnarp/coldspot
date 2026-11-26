/**
 * Feature: rules-check, Property 17: Bisection keeps the lower half and terminates
 * Validates: Requirements 10.2, 10.3, 10.9
 *
 * The oracle is a separate bisection written here over a plain list of outputs (index = input
 * value, because the grid runs 0 to 100 with resolution 1). The generated tables use steps of
 * 0.0000004, so two steps stay within the tolerance (0.0000008) and three steps pass it
 * (0.0000012). That produces pairs where both halves break, one half breaks, or neither does.
 *
 * Limits: the table has 101 grid members and the cap is the default 2000, so the cap is not
 * reached here (the unit tests cover the cap). Every middle output is a number.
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

const binding: DirectionBinding = {
  kind: 'direction',
  input: {
    cell: { sheet: 'S', address: 'A1' },
    load: 0,
    probe: { min: 0, max: 100, resolution: 1 },
  },
  watched: { sheet: 'S', address: 'B1' },
};
const grid = buildGrid(binding.input.probe, binding.input.load);

function fnOf(outs: readonly number[]): SheetFunction {
  const rows = [];
  for (let x = 1; x <= 100; x += 1) {
    const result: CellResult = { kind: 'value', value: outs[x] as number };
    rows.push({ when: [{ sheet: 'S', address: 'A1', value: x }], then: [result] as [CellResult] });
  }
  return { rows, otherwise: [{ kind: 'value', value: outs[0] as number }] };
}

function makeCtx(outs: readonly number[]): { ctx: CheckContext; port: FakeScenarioPort } {
  const port = new FakeScenarioPort({ fn: fnOf(outs) });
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
      config: defaultCheckConfig,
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
}

/** Separate bisection over a list: try (lo, m) first, then (m, hi), else stop. */
function oracle(outs: readonly number[], a: number, b: number): Oracle {
  let lo = a;
  let hi = b;
  const steps: number[] = [];
  while (hi - lo > 1) {
    const m = lo + Math.floor((hi - lo) / 2);
    steps.push(m);
    if (drops(outs[lo] as number, outs[m] as number)) hi = m;
    else if (drops(outs[m] as number, outs[hi] as number)) lo = m;
    else return { lo, hi, notNarrowed: true, steps };
  }
  return { lo, hi, notNarrowed: false, steps };
}

const arbCase = fc
  .record({
    base: fc.integer({ min: -50, max: 50 }),
    ks: fc.array(fc.integer({ min: -4, max: 4 }), { minLength: 101, maxLength: 101 }),
    a: fc.integer({ min: 0, max: 99 }),
    gap: fc.integer({ min: 1, max: 100 }),
  })
  .map(({ base, ks, a, gap }) => {
    const b = Math.min(100, a + gap);
    const outs = ks.map((k) => base + k * STEP);
    return { outs, a: Math.min(a, b - 1), b };
  })
  .filter(({ outs, a, b }) => drops(outs[a] as number, outs[b] as number));

describe('Property 17: Bisection keeps the lower half and terminates', () => {
  it('matches a separate bisection, halves the gap and ends in ceil(log2 g) steps', async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async ({ outs, a, b }) => {
        const { ctx, port } = makeCtx(outs);
        const points = [
          { value: a, out: outs[a] as number },
          { value: b, out: outs[b] as number },
        ];
        const result = await narrowPair(ctx, grid, BigInt(a), BigInt(b), { binding, points });
        const expected = oracle(outs, a, b);

        expect(result.kind).toBe('pair');
        if (result.kind !== 'pair') return;
        // The same pair as the oracle, so the lower half is tried first and kept when it breaks.
        expect(result.from).toBe(expected.lo);
        expect(result.raised).toBe(expected.hi);
        expect(result.note === 'pairNotNarrowed').toBe(expected.notNarrowed);
        // The runs sent are the oracle's middles, in the same order.
        expect(port.log.map((r) => r.inputs[0]?.value)).toEqual(expected.steps);
        // Terminates within ceil(log2 g) runs.
        const g = b - a;
        expect(port.log.length).toBeLessThanOrEqual(Math.ceil(Math.log2(g)));
        // Each completed step at least halves the gap (rounding up). A run that stops with a note
        // returns the pair before its last step could halve it, so the gap is checked without one.
        if (result.note === undefined) {
          let bound = g;
          for (let i = 0; i < port.log.length; i += 1) bound = Math.ceil(bound / 2);
          expect(result.raised - result.from).toBeLessThanOrEqual(Math.max(1, bound));
        }
        // The reported pair is a Breaking_Pair of values that were run or given.
        expect(result.outFrom).toBe(outs[result.from]);
        expect(result.outRaised).toBe(outs[result.raised]);
        expect(drops(result.outFrom, result.outRaised)).toBe(true);
        // Without a note the two members are adjacent.
        if (result.note === undefined) expect(result.raised - result.from).toBe(1);
      }),
      { numRuns: RUNS },
    );
  });
});
