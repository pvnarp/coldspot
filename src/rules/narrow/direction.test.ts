/**
 * Unit tests for Direction narrowing (task 14.3), with the fake scenario port and table functions.
 * Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.9, 10.10 and 10.11.
 */
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { CheckContext } from '../check/context';
import type { CheckDeps } from '../check/context';
import { buildGrid } from '../probe/grid';
import { defaultCheckConfig } from '../types';
import type { CheckConfig } from '../types';
import { findBreakingPair, narrowPair } from './direction';
import type { DirectionBinding, ProbePoint } from './direction';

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

/** A table function over the input value 0..100. The load value 0 is the `otherwise` answer. */
function tableFn(f: (x: number) => CellResult): SheetFunction {
  const rows = [];
  for (let x = 1; x <= 100; x += 1) {
    rows.push({
      when: [{ sheet: 'S', address: 'A1', value: x }],
      then: [f(x)] as [CellResult],
    });
  }
  return { rows, otherwise: [f(0)] };
}

const num = (value: number): CellResult => ({ kind: 'value', value });

function setup(
  fn: SheetFunction,
  config: CheckConfig = defaultCheckConfig,
): { ctx: CheckContext; port: FakeScenarioPort } {
  const port = new FakeScenarioPort({ fn });
  const deps: CheckDeps = {
    port,
    index: buildCellIndex({
      fileName: 'x.xlsx',
      date1904: false,
      sheets: [],
      names: [],
      externalLinks: [],
    }),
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
  return { ctx: new CheckContext(deps, 1, 1), port };
}

const at = (x: number, f: (x: number) => number): ProbePoint => ({ value: x, out: f(x) });
const idx = (v: number): bigint => {
  const i = grid.indexOf(v);
  if (i === undefined) throw new Error('not a member');
  return i;
};

describe('findBreakingPair', () => {
  it('returns the pair with the lowest higher value', () => {
    const pair = findBreakingPair([
      { value: 30, out: 5 },
      { value: 0, out: 10 },
      { value: 10, out: 3 },
      { value: 20, out: 9 },
    ]);
    expect(pair).toEqual({ lower: { value: 0, out: 10 }, higher: { value: 10, out: 3 } });
  });

  it('finds nothing when no adjacent pair falls by more than the tolerance', () => {
    expect(findBreakingPair([])).toBeUndefined();
    expect(findBreakingPair([{ value: 1, out: 1 }])).toBeUndefined();
    expect(
      findBreakingPair([
        { value: 0, out: 1 },
        { value: 1, out: 1 - 0.0000005 },
        { value: 2, out: 2 },
      ]),
    ).toBeUndefined();
  });

  it('does not change its input', () => {
    const points = [
      { value: 2, out: 1 },
      { value: 1, out: 2 },
    ];
    findBreakingPair(points);
    expect(points.map((p) => p.value)).toEqual([2, 1]);
  });
});

describe('narrowPair', () => {
  const step = (x: number): number => (x < 37 ? 100 : 50);

  it('bisects a clean step down to adjacent members within ceil(log2 gap) runs', async () => {
    const { ctx, port } = setup(tableFn((x) => num(step(x))));
    const result = await narrowPair(ctx, grid, idx(0), idx(50), {
      binding,
      points: [at(0, step), at(50, step)],
    });
    expect(result).toMatchObject({ kind: 'pair', from: 36, raised: 37, outFrom: 100, outRaised: 50 });
    expect(result).not.toHaveProperty('note');
    expect(port.log.length).toBeLessThanOrEqual(Math.ceil(Math.log2(50)));
    expect(ctx.counts.narrowing).toBe(port.log.length);
  });

  it('keeps the lower half when both halves break', async () => {
    const falling = (x: number): number => 1000 - x;
    const { ctx } = setup(tableFn((x) => num(falling(x))));
    const result = await narrowPair(ctx, grid, idx(0), idx(100), {
      binding,
      points: [at(0, falling), at(100, falling)],
    });
    expect(result).toMatchObject({ kind: 'pair', from: 0, raised: 1 });
  });

  it('takes the upper half when only it breaks', async () => {
    const late = (x: number): number => (x < 80 ? 7 : 1);
    const { ctx } = setup(tableFn((x) => num(late(x))));
    const result = await narrowPair(ctx, grid, idx(0), idx(100), {
      binding,
      points: [at(0, late), at(100, late)],
    });
    expect(result).toMatchObject({ kind: 'pair', from: 79, raised: 80 });
  });

  it('stops with pairNotNarrowed when neither half breaks, reporting the pair known', async () => {
    // Each half falls by 0.0000007 (within the tolerance), the whole by 0.0000014 (beyond it).
    const out = (x: number): number => (x === 100 ? 9.9999986 : x === 50 ? 9.9999993 : 10);
    const { ctx, port } = setup(tableFn((x) => num(out(x))));
    const result = await narrowPair(ctx, grid, idx(0), idx(100), {
      binding,
      points: [at(0, out), at(100, out)],
    });
    expect(result).toMatchObject({
      kind: 'pair',
      from: 0,
      raised: 100,
      note: 'pairNotNarrowed',
    });
    expect(port.log).toHaveLength(1);
  });

  it('stops with pairNotNarrowed when the middle output is not a number', async () => {
    const fn = tableFn((x) => (x === 50 ? { kind: 'error', code: '#DIV/0!' } : num(x < 50 ? 9 : 1)));
    const { ctx } = setup(fn);
    const result = await narrowPair(ctx, grid, idx(0), idx(100), {
      binding,
      points: [{ value: 0, out: 9 }, { value: 100, out: 1 }],
    });
    expect(result).toMatchObject({ kind: 'pair', from: 0, raised: 100, note: 'pairNotNarrowed' });
  });

  it('stops with capRanOut and the narrowest known pair when the cap is used up', async () => {
    const config: CheckConfig = { probeBudget: 2000, narrowingCap: 2 };
    const { ctx, port } = setup(tableFn((x) => num(step(x))), config);
    const result = await narrowPair(ctx, grid, idx(0), idx(100), {
      binding,
      points: [at(0, step), at(100, step)],
    });
    expect(port.log).toHaveLength(2);
    expect(ctx.counts.narrowing).toBe(2);
    expect(result).toMatchObject({ kind: 'pair', note: 'capRanOut' });
    if (result.kind !== 'pair') throw new Error('expected a pair');
    expect(result.raised).toBeGreaterThan(result.from);
    expect(step(result.from) - step(result.raised)).toBeGreaterThan(0.000001);
  });

  it('sends nothing and gives noNarrowing when the cap is 0', async () => {
    const config: CheckConfig = { probeBudget: 0, narrowingCap: 0 };
    const { ctx, port } = setup(tableFn((x) => num(step(x))), config);
    const result = await narrowPair(ctx, grid, idx(0), idx(50), {
      binding,
      points: [at(0, step), at(50, step)],
    });
    expect(port.log).toHaveLength(0);
    expect(result).toMatchObject({ kind: 'pair', from: 0, raised: 50, note: 'noNarrowing' });
  });

  it('returns an adjacent pair at once, with no run and no note', async () => {
    const { ctx, port } = setup(tableFn((x) => num(step(x))));
    const result = await narrowPair(ctx, grid, idx(36), idx(37), {
      binding,
      points: [at(36, step), at(37, step)],
    });
    expect(port.log).toHaveLength(0);
    expect(result).toMatchObject({ kind: 'pair', from: 36, raised: 37 });
    expect(result).not.toHaveProperty('note');
  });

  it('costs nothing for a middle value that was probed', async () => {
    // A cap of 0 now returns the pair unchanged (Requirement 11, criterion 10; PR #48 review round
    // 1, should fix 2), so the used cap comes from one narrowing run sent first.
    const config: CheckConfig = { probeBudget: 2000, narrowingCap: 1 };
    const { ctx, port } = setup(tableFn((x) => num(step(x))), config);
    await ctx.send({ inputs: [{ sheet: 'S', address: 'A1', value: 99 }], outputs: [binding.watched] }, 'narrowing');
    // The middle of 0 and 74 is 37, which is already known. The used cap stops the next run.
    const result = await narrowPair(ctx, grid, idx(0), idx(74), {
      binding,
      points: [at(0, step), at(37, step), at(74, step)],
    });
    expect(port.log.length).toBe(1);
    expect(result).toMatchObject({ kind: 'pair', from: 0, raised: 37 });
    expect(result).toMatchObject({ note: 'capRanOut' });
  });

  it('does not count a run answered from the context cache against the cap', async () => {
    const { ctx, port } = setup(tableFn((x) => num(step(x))));
    await ctx.send(
      {
        inputs: [{ sheet: 'S', address: 'A1', value: 25 }],
        outputs: [{ sheet: 'S', address: 'B1' }],
      },
      'probe',
    );
    const result = await narrowPair(ctx, grid, idx(0), idx(50), {
      binding,
      points: [at(0, step), at(50, step)],
    });
    expect(result).toMatchObject({ kind: 'pair', from: 36, raised: 37 });
    const sentAt25 = port.log.filter((r) => r.inputs[0]?.value === 25);
    expect(sentAt25).toHaveLength(1);
    expect(ctx.counts.narrowing).toBe(port.log.length - 1);
  });

  it('reports an engine failure and a stale check without a pair', async () => {
    const failing = new FakeScenarioPort({ fn: tableFn((x) => num(step(x))), engineFailAt: 1 });
    const deps = setup(tableFn((x) => num(step(x)))).ctx.deps;
    const ctx = new CheckContext({ ...deps, port: failing }, 1, 1);
    const failed = await narrowPair(ctx, grid, idx(0), idx(50), {
      binding,
      points: [at(0, step), at(50, step)],
    });
    expect(failed).toEqual({ kind: 'engineFailed' });

    const stale = new CheckContext({ ...deps, isCurrent: () => false }, 1, 1);
    expect(
      await narrowPair(stale, grid, idx(0), idx(50), {
        binding,
        points: [at(0, step), at(50, step)],
      }),
    ).toEqual({ kind: 'stale' });
  });

  it('reports a cannot-test middle result', async () => {
    const port = new FakeScenarioPort({ fn: tableFn((x) => num(step(x))), cannotTestAt: 1 });
    const deps = setup(tableFn((x) => num(step(x)))).ctx.deps;
    const ctx = new CheckContext({ ...deps, port }, 1, 1);
    expect(
      await narrowPair(ctx, grid, idx(0), idx(50), {
        binding,
        points: [at(0, step), at(50, step)],
      }),
    ).toEqual({ kind: 'cannotTest', cells: [{ cell: binding.watched, reasons: [{ type: 'unparsable' }] }] });
  });

  it('throws when the output at a pair member is not known', async () => {
    const { ctx } = setup(tableFn((x) => num(step(x))));
    await expect(
      narrowPair(ctx, grid, idx(0), idx(50), { binding, points: [at(0, step)] }),
    ).rejects.toThrow(RangeError);
  });
});
