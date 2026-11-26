import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, InputAssignment, ScenarioRequest } from '../../model/results';
import { arbSheetFunctionOver } from '../../testing/arbRules';
import { evalSheetFunction, FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction, SheetFunctionRow } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { CheckContext } from '../check/context';
import type { CheckDeps, PortResult, ScenarioPort } from '../check/context';
import { judgeBounds, judgeDirectionOutput, judgeDirectionPair, judgeTotals } from '../compare/judge';
import { exactOf, fromExact } from '../compare/exact';
import { toObserved } from '../compare/observed';
import { buildGrid } from '../probe/grid';
import { toRequest } from '../probe/plan';
import { defaultCheckConfig } from '../types';
import type { CheckConfig, Observed, ResolvedInput } from '../types';
import { narrowPair } from './direction';
import type { DirectionBinding } from './direction';
import { shrinkOffsetting, shrinkScenario } from './shrink';
import type { BrokenJudgement, OffsettingBinding, ScenarioJudge, ShrinkBinding } from './shrink';
import { compareOffsetSmallness, compareSmallness } from './smallness';

// PR #48 review round 1. Each case is worked by hand from Requirements 9 to 11, 13 and 14 and
// design Decisions R7 to R9.

const num = (value: number): Observed => ({ kind: 'number', value });
const cell = (value: number): CellResult => ({ kind: 'value', value });
const watched = { sheet: 'S', address: 'B1' };

function deps(port: ScenarioPort, config: CheckConfig, isCurrent: () => boolean = () => true): CheckDeps {
  return {
    port,
    index: buildCellIndex({ fileName: 'x.xlsx', date1904: false, sheets: [], names: [], externalLinks: [] }),
    config,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
}

function context(fn: SheetFunction, config: CheckConfig = defaultCheckConfig): { ctx: CheckContext; port: FakeScenarioPort } {
  const port = new FakeScenarioPort({ fn });
  return { ctx: new CheckContext(deps(port, config), 1, 1), port };
}

/** A sheet function over one input A1: `answer(x)` for each listed x, `otherwise` for the rest. */
function over(xs: readonly number[], answer: (x: number) => CellResult, otherwise: CellResult = cell(0)): SheetFunction {
  return {
    rows: xs.map((x): SheetFunctionRow => ({ when: [{ sheet: 'S', address: 'A1', value: x }], then: [answer(x)] })),
    otherwise: [otherwise],
  };
}

function boundsInput(load: number, min: number, max: number, resolution: number): ResolvedInput {
  return { cell: { sheet: 'S', address: 'A1' }, load, probe: { min, max, resolution } };
}

const boundsJudge = (lower: number, upper: number): ScenarioJudge => ({
  outputs: [watched],
  judge: (results) => {
    const observed = toObserved(results[0]!);
    return observed === 'cannotTest' ? 'cannotTest' : judgeBounds(observed, lower, upper);
  },
});

const outOfBounds = (value: number, lower = 0, upper = 10): BrokenJudgement => ({
  broken: true,
  expected: { kind: 'between', lower, upper },
  actual: num(value),
});

describe('PR #48 review round 1, blocking 1: Direction and Bounds judge the difference, as Requirement 9 says', () => {
  const high = 10000000000.000002;
  it('breaks a Direction pair whose drop is above the tolerance at a large magnitude', () => {
    expect(high - 1e10).toBeGreaterThan(0.000001);
    expect(judgeDirectionPair(num(high), num(1e10))).toMatchObject({ broken: true });
  });

  it('breaks Bounds when the output is above the upper value by more than the tolerance', () => {
    expect(judgeBounds(num(high), 0, 1e10)).toMatchObject({ broken: true });
    expect(judgeBounds(num(-high), -1e10, 0)).toMatchObject({ broken: true });
  });

  it('holds Bounds at the upper value plus exactly the tolerance', () => {
    expect(judgeBounds(num(0.000001), 0, 0)).toEqual({ broken: false });
    expect(judgeBounds(num(-0.000001), 0, 0)).toEqual({ broken: false });
  });
});

describe('PR #48 review round 1, blocking 2: narrowing keeps the cells and reasons of a Can\'t test result', () => {
  it('shrinkScenario names the cannot-test cells in output order with their reasons', async () => {
    const totalCell = { sheet: 'S', address: 'T1' };
    const rows = [{ sheet: 'S', address: 'B2' }, { sheet: 'S', address: 'B3' }, { sheet: 'S', address: 'B4' }];
    const fn: SheetFunction = {
      rows: [
        {
          when: [{ sheet: 'S', address: 'A1', value: 50 }],
          then: [cell(1), { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] }, cell(1), { kind: 'cannotTest', reasons: [{ type: 'oneCellLookup' }] }],
        },
      ],
      otherwise: [cell(0)],
    };
    const { ctx } = context(fn);
    const binding: ShrinkBinding = { kind: 'totals', total: totalCell, rows, inputs: [boundsInput(0, 0, 100, 1)] };
    const judge: ScenarioJudge = { outputs: [totalCell, ...rows], judge: () => 'cannotTest' };
    const result = await shrinkScenario(ctx, binding, { slots: [100], ref: [0] }, judge, outOfBounds(50));
    expect(result).toEqual({
      kind: 'cannotTest',
      cells: [
        { cell: rows[0], reasons: [{ type: 'unparsable' }] },
        { cell: rows[2], reasons: [{ type: 'oneCellLookup' }] },
      ],
    });
  });

  it('narrowPair and shrinkOffsetting name the watched cell with its reasons', async () => {
    const reasons = [{ type: 'unparsable' }] as const;
    const fn = over([2], () => ({ kind: 'cannotTest', reasons: [...reasons] }));
    const { ctx } = context(fn);
    const binding: DirectionBinding = { kind: 'direction', watched, input: boundsInput(0, 0, 4, 1) };
    const grid = buildGrid(binding.input.probe, 0);
    const pair = await narrowPair(ctx, grid, 0n, 4n, { binding, points: [{ value: 0, out: 10 }, { value: 4, out: 0 }] });
    expect(pair).toEqual({ kind: 'cannotTest', cells: [{ cell: watched, reasons: [...reasons] }] });

    const offsetting: OffsettingBinding = {
      kind: 'offsetting',
      watched,
      base: boundsInput(100, 0, 100, 1),
      refund: { sheet: 'S', address: 'C1' },
      rebooking: { sheet: 'S', address: 'D1' },
      refundLoad: 0,
      rebookingLoad: 0,
      refundAmount: { min: 1, max: 50, resolution: 1 },
    };
    const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [cell(0)] }, cannotTestAt: 1 });
    const shrunk = await shrinkOffsetting(new CheckContext(deps(port, defaultCheckConfig), 1, 1), offsetting, {
      x: 100,
      r: 50,
      judgement: { broken: true, expected: { kind: 'observed', value: num(0) }, actual: num(1) },
    });
    expect(shrunk).toEqual({ kind: 'cannotTest', cells: [{ cell: watched, reasons: [...reasons] }] });
  });
});

const request = (value: number, address = 'A1'): ScenarioRequest => ({
  inputs: [{ sheet: 'S', address, value }],
  outputs: [watched],
});

class CountingPort implements ScenarioPort {
  runs = 0;
  constructor(private readonly during: () => void = () => undefined) {}
  run(): Promise<PortResult> {
    this.runs += 1;
    this.during();
    return Promise.resolve({ kind: 'outcome', outcome: { results: [cell(this.runs)], runDurationMs: 0 } });
  }
}

describe('PR #48 review round 1, blocking 3: a stale rule gets no answer from the cache', () => {
  it('returns stale for a cached request once the rule is stale', async () => {
    let current = true;
    const port = new CountingPort();
    const ctx = new CheckContext(deps(port, defaultCheckConfig, () => current), 1, 1);
    expect(await ctx.send(request(5), 'probe')).toMatchObject({ kind: 'outcome', cached: false });
    current = false;
    expect(await ctx.send(request(5), 'probe')).toEqual({ kind: 'stale' });
  });

  it('does not keep an answer that came back after the rule turned stale', async () => {
    let current = true;
    const port = new CountingPort(() => {
      current = false;
    });
    const ctx = new CheckContext(deps(port, defaultCheckConfig, () => current), 1, 1);
    expect(await ctx.send(request(5), 'probe')).toEqual({ kind: 'stale' });
    current = true;
    const again = await ctx.send(request(5), 'probe');
    expect(again).toMatchObject({ kind: 'stale' });
    expect(port.runs).toBe(2);
  });
});

describe('PR #48 review round 1, blocking 4: the Baseline_Run has its own purpose and counter', () => {
  it('counts a baseline run apart from the probe, Reference and narrowing runs', async () => {
    const ctx = new CheckContext(deps(new CountingPort(), defaultCheckConfig), 1, 1);
    await ctx.send({ inputs: [], outputs: [watched] }, 'baseline');
    expect(ctx.counts).toEqual({ baseline: 1, probe: 0, reference: 0, narrowing: 0 });
  });
});

describe('PR #48 review round 1, blocking 5: a cache hit costs nothing, even when the cap is used (design N1 to N3)', () => {
  it('shrinkScenario finishes from the cache with no note', async () => {
    const binding: ShrinkBinding = { kind: 'bounds', watched, lower: 0, upper: 10, inputs: [boundsInput(0, 1, 8, 1)] };
    const { ctx, port } = context(over([2, 3, 4, 5, 6, 7, 8], () => cell(50), cell(5)), { probeBudget: 2, narrowingCap: 2 });
    await ctx.send(toRequest(binding, { slots: [1], ref: [0] }, [watched]), 'probe');
    const result = await shrinkScenario(ctx, binding, { slots: [8], ref: [0] }, boundsJudge(0, 10), outOfBounds(50));
    expect(result).toEqual({ kind: 'shrunk', scenario: { slots: [2], ref: [0] }, judgement: outOfBounds(50) });
    expect(ctx.counts.narrowing).toBe(2);
    expect(port.log).toHaveLength(3);
  });

  it('narrowPair finishes from the cache with no note', async () => {
    const binding: DirectionBinding = { kind: 'direction', watched, input: boundsInput(0, 0, 4, 1) };
    const { ctx } = context(over([0, 1], () => cell(10), cell(0)), { probeBudget: 1, narrowingCap: 1 });
    await ctx.send(toRequest(binding, { slots: [1], ref: [0] }, [watched]), 'probe');
    const grid = buildGrid(binding.input.probe, 0);
    const pair = await narrowPair(ctx, grid, 0n, 4n, { binding, points: [{ value: 0, out: 10 }, { value: 4, out: 0 }] });
    expect(pair).toEqual({ kind: 'pair', a: 1n, b: 2n, from: 1, raised: 2, outFrom: 10, outRaised: 0 });
  });

  it('shrinkOffsetting finishes from the cache with no note', async () => {
    const binding: OffsettingBinding = {
      kind: 'offsetting',
      watched,
      base: boundsInput(100, 0, 100, 1),
      refund: { sheet: 'S', address: 'C1' },
      rebooking: { sheet: 'S', address: 'D1' },
      refundLoad: 0,
      rebookingLoad: 0,
      refundAmount: { min: 1, max: 50, resolution: 1 },
    };
    const changed = (r: number): InputAssignment[] => [
      { sheet: 'S', address: 'A1', value: 100 },
      { sheet: 'S', address: 'C1', value: 0 - r },
      { sheet: 'S', address: 'D1', value: r },
    ];
    const fn: SheetFunction = { rows: [1, 2].map((r) => ({ when: changed(r), then: [cell(1)] })), otherwise: [cell(0)] };
    const { ctx } = context(fn, { probeBudget: 1, narrowingCap: 1 });
    await ctx.send(toRequest(binding, { x: 100, r: 1 }, [watched]), 'probe');
    const result = await shrinkOffsetting(ctx, binding, {
      x: 100,
      r: 2,
      judgement: { broken: true, expected: { kind: 'observed', value: num(0) }, actual: num(1) },
    });
    expect(result).toMatchObject({ kind: 'shrunk', x: 100, r: 1 });
    expect(result).not.toHaveProperty('note');
  });
});

describe('PR #48 review round 1, should fix 1: a Direction output that is not a number is judged on its own', () => {
  it('breaks a scenario whose output is not a number, expecting a number', () => {
    const text: Observed = { kind: 'text', value: 'x' };
    expect(judgeDirectionOutput(text)).toEqual({ broken: true, expected: { kind: 'aNumber' }, actual: text });
    expect(judgeDirectionOutput(num(1))).toEqual({ broken: false });
  });

  it('refuses to judge a pair whose lower output is not a number, instead of saying it holds', () => {
    expect(() => judgeDirectionPair({ kind: 'text', value: 'x' }, num(1))).toThrow(RangeError);
  });
});

describe('PR #48 review round 1, should fix 2: a cap of 0 leaves the Breaking_Pair unchanged (Requirement 11, criterion 10)', () => {
  it('returns the pair as given with noNarrowing, even when a middle output is known', async () => {
    const binding: DirectionBinding = { kind: 'direction', watched, input: boundsInput(0, 0, 4, 1) };
    const { ctx, port } = context(over([], () => cell(0)), { probeBudget: 0, narrowingCap: 0 });
    const grid = buildGrid(binding.input.probe, 0);
    const points = [{ value: 0, out: 10 }, { value: 2, out: 0 }, { value: 4, out: 0 }];
    expect(await narrowPair(ctx, grid, 0n, 4n, { binding, points })).toEqual({
      kind: 'pair', a: 0n, b: 4n, from: 0, raised: 4, outFrom: 10, outRaised: 0, note: 'noNarrowing',
    });
    expect(await narrowPair(ctx, grid, 0n, 1n, { binding, points: [{ value: 0, out: 10 }, { value: 1, out: 0 }] })).toMatchObject({
      note: 'noNarrowing',
    });
    expect(port.log).toHaveLength(0);
  });
});

describe('PR #48 review round 1, should fix 3: a Totals sum does not overflow on the way', () => {
  it('holds for rows 1e308, 1e308 and -1e308 against a total of 1e308', () => {
    const rows = [1e308, 1e308, -1e308].map((value, i) => ({ cell: { sheet: 'S', address: `B${i + 2}` }, value: num(value) }));
    expect(judgeTotals(rows, num(1e308))).toEqual({ broken: false });
  });
});

describe('PR #48 review round 1, should fix 4: distances too large for a double still order scenarios', () => {
  it('compareSmallness orders two distances that both overflow by their scaled values', () => {
    // Round 2 replaced the scaled copies with exact distances (blocking 2).
    const size = (exact: bigint, tryOrder: number) => ({
      changedCount: 1, totalDistance: Infinity, totalDistanceExact: exact, changedIndexes: [0], tryOrder,
    });
    expect(compareSmallness(size(exactOf(1e307) * 30n, 1), size(exactOf(1e307) * 31n, 0))).toBe(-1);
    const offset = (exact: bigint, tryOrder: number) => ({ r: 1, xDistance: Infinity, xDistanceExact: exact, tryOrder });
    expect(compareOffsetSmallness(offset(exactOf(1e307) * 30n, 1), offset(exactOf(1e307) * 31n, 0))).toBe(-1);
  });

  it('shrinkScenario reports the nearer break when both distances overflow', async () => {
    const input = boundsInput(-1e308, -1e308, 1e308, 1e307);
    const grid = buildGrid(input.probe, input.load);
    const members = Array.from({ length: Number(grid.size) }, (_, i) => grid.at(BigInt(i)));
    const { ctx } = context(over(members, (x) => cell(x >= 8e307 ? 50 : 5), cell(5)));
    const binding: ShrinkBinding = { kind: 'bounds', watched, lower: 0, upper: 10, inputs: [input] };
    const result = await shrinkScenario(ctx, binding, { slots: [1e308], ref: [-1e308] }, boundsJudge(0, 10), outOfBounds(50));
    expect(result).toMatchObject({ kind: 'shrunk', scenario: { slots: [8e307] } });
  });
});

describe('PR #48 review round 1, should fix 5: a cached rejection is replayed only for the same input order', () => {
  it('sends again when the same assignments come in another order', async () => {
    const port = new FakeScenarioPort({
      fn: { rows: [], otherwise: [cell(0)] },
      rejectAt: {
        run: 1,
        rejection: {
          code: 'invalid_request',
          items: [{ list: 'inputs', position: 2, requestPosition: 2, sheet: 'S', address: 'B1', reasons: ['formula_cell'] }],
        },
      },
    });
    const ctx = new CheckContext(deps(port, defaultCheckConfig), 1, 1);
    const a: InputAssignment = { sheet: 'S', address: 'A1', value: 1 };
    const b: InputAssignment = { sheet: 'S', address: 'B1', value: 2 };
    expect(await ctx.send({ inputs: [a, b], outputs: [watched] }, 'probe')).toMatchObject({ kind: 'rejected' });
    expect(await ctx.send({ inputs: [a, b], outputs: [watched] }, 'probe')).toMatchObject({ kind: 'rejected', cached: true });
    expect(await ctx.send({ inputs: [b, a], outputs: [watched] }, 'probe')).toMatchObject({ cached: false });
    expect(port.log).toHaveLength(2);
  });
});

describe('PR #48 review round 1, should fix 7: generated sheet functions can tell a reordered block apart', () => {
  it('draws conditions over the given cells, so some function answers two orders differently', () => {
    const e1 = { sheet: 'S', address: 'E1' };
    const e2 = { sheet: 'S', address: 'E2' };
    const load: ScenarioRequest = { inputs: [{ ...e1, value: 1 }, { ...e2, value: 2 }], outputs: [watched] };
    const swapped: ScenarioRequest = { inputs: [{ ...e1, value: 2 }, { ...e2, value: 1 }], outputs: [watched] };
    const fns = fc.sample(arbSheetFunctionOver([e1, e2], fc.constantFrom(1, 2)), { numRuns: 200, seed: 7 });
    const differs = fns.filter((fn) => JSON.stringify(evalSheetFunction(fn, load)) !== JSON.stringify(evalSheetFunction(fn, swapped)));
    expect(differs.length).toBeGreaterThan(0);
  });
});

// PR #48 review round 2. The overflow fixes of round 1 were not exact enough.

describe('PR #48 review round 2, blocking 1: an overflowing Totals sum is exactly rounded', () => {
  const M = Number.MAX_VALUE;
  const rowsOf = (values: number[]) =>
    values.map((value, i) => ({ cell: { sheet: 'S', address: `B${i + 2}` }, value: num(value) }));

  it('holds for rows MAX_VALUE, 2^970 and -2^970 against a total of MAX_VALUE', () => {
    expect(judgeTotals(rowsOf([M, 2 ** 970, -(2 ** 970)]), num(M))).toEqual({ broken: false });
  });

  it('breaks for rows M, M, 1, -M and -M against a total of 0, whose exact sum is 1', () => {
    expect(judgeTotals(rowsOf([M, M, 1, -M, -M]), num(0))).toMatchObject({
      broken: true,
      expected: { kind: 'sum', value: 1 },
    });
  });

  it('keeps the in-order sum of Requirement 9, criterion 7 while it stays finite', () => {
    // 1e16 + 1 is 1e16 in floating point, so the in-order sum is 0, as a spreadsheet adds it.
    expect(judgeTotals(rowsOf([1e16, 1, -1e16]), num(0))).toEqual({ broken: false });
  });
});

describe('PR #48 review round 2, blocking 2: distances compare exactly, as one key per size', () => {
  const u = 2 ** 1023;

  it('shrinkScenario keeps the nearer of two breaks whose distances both overflow', async () => {
    const input = boundsInput(-u, u, u + 2 ** 971, u);
    const { ctx } = context(over([u, u + 2 ** 971], () => cell(50), cell(5)));
    const binding: ShrinkBinding = { kind: 'bounds', watched, lower: 0, upper: 10, inputs: [input] };
    const result = await shrinkScenario(ctx, binding, { slots: [u + 2 ** 971], ref: [-u] }, boundsJudge(0, 10), outOfBounds(50));
    expect(result).toMatchObject({ kind: 'shrunk', scenario: { slots: [u] } });
  });

  it('orders sizes with and without an exact distance without a cycle (Property 19)', () => {
    const size = (tryOrder: number, exact?: bigint) => ({
      changedCount: 1, totalDistance: Infinity, changedIndexes: [0], tryOrder,
      ...(exact === undefined ? {} : { totalDistanceExact: exact }),
    });
    const a = size(0, 3n << 2000n);
    const b = size(1);
    const c = size(2, 1n << 2000n);
    const sorted = [a, b, c].sort(compareSmallness);
    for (let i = 0; i < 3; i += 1) {
      for (let j = i + 1; j < 3; j += 1) expect(compareSmallness(sorted[i]!, sorted[j]!)).toBe(-1);
    }
    const offset = (tryOrder: number, exact?: bigint) => ({
      r: 1, xDistance: Infinity, tryOrder, ...(exact === undefined ? {} : { xDistanceExact: exact }),
    });
    const offsets = [offset(0, 3n << 2000n), offset(1), offset(2, 1n << 2000n)].sort(compareOffsetSmallness);
    for (let i = 0; i < 3; i += 1) {
      for (let j = i + 1; j < 3; j += 1) expect(compareOffsetSmallness(offsets[i]!, offsets[j]!)).toBe(-1);
    }
  });
});

describe('PR #48 review round 2, should fix 1: a rejection and an outcome for one set of assignments both stay cached', () => {
  const a: InputAssignment = { sheet: 'S', address: 'A1', value: 1 };
  const b: InputAssignment = { sheet: 'S', address: 'B1', value: 2 };
  const rejection = (position: number) => ({
    code: 'invalid_request' as const,
    items: [{ list: 'inputs' as const, position, requestPosition: position, sheet: 'S', address: 'B1', reasons: ['formula_cell' as const] as ['formula_cell'] }] as [never],
  });

  it('replays the exact order\'s rejection after another order succeeded', async () => {
    const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [cell(0)] }, rejectAt: { run: 1, rejection: rejection(2) } });
    const ctx = new CheckContext(deps(port, defaultCheckConfig), 1, 1);
    await ctx.send({ inputs: [a, b], outputs: [watched] }, 'probe');
    await ctx.send({ inputs: [b, a], outputs: [watched] }, 'probe');
    expect(await ctx.send({ inputs: [a, b], outputs: [watched] }, 'probe')).toMatchObject({ kind: 'rejected', cached: true });
    expect(await ctx.send({ inputs: [b, a], outputs: [watched] }, 'probe')).toMatchObject({ kind: 'outcome', cached: true });
    expect(port.log).toHaveLength(2);
  });

  it('keeps each order\'s own rejection when both orders are rejected', async () => {
    let runs = 0;
    const port: ScenarioPort = {
      run: () => {
        runs += 1;
        return Promise.resolve({ kind: 'rejected', rejection: rejection(runs === 1 ? 2 : 1) } as PortResult);
      },
    };
    const ctx = new CheckContext(deps(port, defaultCheckConfig), 1, 1);
    await ctx.send({ inputs: [a, b], outputs: [watched] }, 'probe');
    await ctx.send({ inputs: [b, a], outputs: [watched] }, 'probe');
    expect(ctx.isCached({ inputs: [a, b], outputs: [watched] })).toBe(true);
    expect(await ctx.send({ inputs: [a, b], outputs: [watched] }, 'probe')).toMatchObject({
      kind: 'rejected', cached: true, rejection: rejection(2),
    });
    expect(runs).toBe(2);
  });
});

describe('PR #48 review round 2, should fix 3: the pair judge checks its lower output first', () => {
  it('refuses a pair whose two outputs are both not numbers', () => {
    expect(() => judgeDirectionPair({ kind: 'text', value: 'x' }, { kind: 'text', value: 'y' })).toThrow(RangeError);
  });
});

describe('PR #48 review round 2: exact arithmetic on doubles', () => {
  it('turns doubles into exact integers and back without loss', () => {
    for (const x of [0, 1, -1, 0.1, 1e-310, Number.MIN_VALUE, -Number.MIN_VALUE, 2 ** -1022, Number.MAX_VALUE, -Number.MAX_VALUE, 123456.789]) {
      expect(fromExact(exactOf(x))).toBe(x);
    }
    expect(exactOf(1)).toBe(1n << 1074n);
    expect(exactOf(Number.MIN_VALUE)).toBe(1n);
  });

  it('rounds exact sums as one IEEE 754 addition would, ties to even', () => {
    const pairs: [number, number][] = [[0.1, 0.2], [1, 2 ** -53], [1, 2 ** -52 + 2 ** -53], [1e308, -1e292], [Number.MAX_VALUE, 2 ** 969], [2 ** -1022, -Number.MIN_VALUE]];
    for (const [a, b] of pairs) expect(fromExact(exactOf(a) + exactOf(b))).toBe(a + b);
    expect(fromExact(exactOf(Number.MAX_VALUE) + exactOf(2 ** 970))).toBe(Infinity);
    expect(() => exactOf(Infinity)).toThrow(RangeError);
  });
});
