/**
 * Unit tests for shrinking the Offsetting_Pair_Pattern (task 14.6, design N3), with the fake
 * scenario port and table functions. Requirements 8.5, 11.1, 11.5, 11.6 and 11.11.
 */
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction, SheetFunctionRow } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { CheckContext } from '../check/context';
import type { CheckDeps } from '../check/context';
import { defaultCheckConfig } from '../types';
import type { CheckConfig } from '../types';
import { shrinkOffsetting } from './shrink';
import type { BrokenJudgement, OffsettingBinding } from './shrink';

const num = (value: number): CellResult => ({ kind: 'value', value });

function binding(load: number): OffsettingBinding {
  return {
    kind: 'offsetting',
    watched: { sheet: 'S', address: 'D1' },
    base: { cell: { sheet: 'S', address: 'A1' }, load, probe: { min: 0, max: 100, resolution: 1 } },
    refund: { sheet: 'S', address: 'B1' },
    rebooking: { sheet: 'S', address: 'C1' },
    refundLoad: 0,
    rebookingLoad: 0,
    refundAmount: { min: 1, max: 50, resolution: 1 },
  };
}

/** The changed run (X, -R, +R) answers `answer(x, r)`. Every Reference answers 0. */
function table(answer: (x: number, r: number) => number): SheetFunction {
  const rows: SheetFunctionRow[] = [];
  for (let x = 0; x <= 100; x += 1) {
    for (let r = 1; r <= 50; r += 1) {
      rows.push({
        when: [
          { sheet: 'S', address: 'A1', value: x },
          { sheet: 'S', address: 'B1', value: 0 - r },
          { sheet: 'S', address: 'C1', value: r },
        ],
        then: [num(answer(x, r))],
      });
    }
  }
  return { rows, otherwise: [num(0)] };
}

const startJudgement: BrokenJudgement = {
  broken: true,
  expected: { kind: 'observed', value: { kind: 'number', value: 0 } },
  actual: { kind: 'number', value: 1 },
};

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

function valueOf(request: ScenarioRequest, address: string): unknown {
  return request.inputs.find((a) => a.address === address)?.value;
}

describe('shrinkOffsetting: reducing R', () => {
  it('reduces R to the grid minimum when every R breaks, and reports Base, Refund and Rebooking', async () => {
    const { ctx } = setup(table(() => 1));
    const result = await shrinkOffsetting(ctx, binding(100), { x: 100, r: 50, judgement: startJudgement });
    expect(result).toMatchObject({ kind: 'shrunk', x: 100, r: 1, base: 100, refund: -1, rebooking: 1 });
    expect(result).not.toHaveProperty('note');
  });

  it('finds the smallest breaking R at a threshold', async () => {
    const { ctx } = setup(table((_x, r) => (r >= 7 ? 1 : 0)));
    const result = await shrinkOffsetting(ctx, binding(100), { x: 100, r: 50, judgement: startJudgement });
    expect(result).toMatchObject({ kind: 'shrunk', x: 100, r: 7 });
  });

  it('never runs R equal to 0 as a changed run', async () => {
    const { ctx, port } = setup(table(() => 1));
    // Every request asked of the context, including the ones its cache answers (PR #48 review round
    // 2, should fix 4: a changed R 0 run is answered from the cached Reference, so the port log
    // alone cannot see it).
    const asked: ScenarioRequest[] = [];
    const send = ctx.send.bind(ctx);
    ctx.send = (request, purpose) => {
      asked.push(request);
      return send(request, purpose);
    };
    const result = await shrinkOffsetting(ctx, binding(100), { x: 100, r: 50, judgement: startJudgement });
    const changed = port.log.filter((q) => valueOf(q, 'C1') !== 0);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((q) => (valueOf(q, 'C1') as number) >= 1)).toBe(true);
    // A changed run with R 0 is the same request as the Reference, so filtering cannot see one. Each
    // R 0 request must be a Reference sent once for its X, and the smallest R found is the grid
    // minimum 1 (PR #48 review round 1, should fix 6).
    const references = asked.filter((q) => valueOf(q, 'C1') === 0).map((q) => valueOf(q, 'A1'));
    expect(references.length).toBeGreaterThan(0);
    expect(new Set(references).size).toBe(references.length);
    expect(result).toMatchObject({ kind: 'shrunk', r: 1 });
  });
});

describe('shrinkOffsetting: reducing X', () => {
  it('reduces X toward the load value from above', async () => {
    const { ctx } = setup(table((x) => (x >= 30 ? 1 : 0)));
    const result = await shrinkOffsetting(ctx, binding(10), { x: 80, r: 1, judgement: startJudgement });
    expect(result).toMatchObject({ kind: 'shrunk', x: 30, r: 1 });
  });

  it('reduces X toward the load value from below', async () => {
    const { ctx } = setup(table((x) => (x <= 60 ? 1 : 0)));
    const result = await shrinkOffsetting(ctx, binding(90), { x: 20, r: 1, judgement: startJudgement });
    expect(result).toMatchObject({ kind: 'shrunk', x: 60, r: 1 });
  });

  it('sends the Reference of a new X once', async () => {
    const { ctx, port } = setup(table((x) => (x >= 30 ? 1 : 0)));
    await shrinkOffsetting(ctx, binding(10), { x: 80, r: 1, judgement: startJudgement });
    const references = port.log.filter((q) => valueOf(q, 'C1') === 0);
    const xs = references.map((q) => valueOf(q, 'A1'));
    expect(xs.length).toBeGreaterThan(1);
    expect(new Set(xs).size).toBe(xs.length);
    expect(ctx.counts.narrowing).toBe(port.log.length);
  });
});

describe('shrinkOffsetting: the cap and pairs that cannot be reduced', () => {
  it('stops with capRanOut and keeps the smallest breaking pair known', async () => {
    const { ctx, port } = setup(table(() => 1), { ...defaultCheckConfig, narrowingCap: 2 });
    const result = await shrinkOffsetting(ctx, binding(100), { x: 100, r: 50, judgement: startJudgement });
    expect(port.log.length).toBe(2);
    // The two runs are the Reference at X 100 and the changed run at R 25, the first midpoint, which
    // breaks (PR #48 review round 1, should fix 6: the first version did not check the pair).
    expect(result).toMatchObject({ kind: 'shrunk', x: 100, r: 25, note: 'capRanOut' });
    expect(port.log.map((q) => valueOf(q, 'C1'))).toEqual([0, 25]);
  });

  it('sends nothing and gives noNarrowing when the cap is 0', async () => {
    const { ctx, port } = setup(table(() => 1), { ...defaultCheckConfig, narrowingCap: 0 });
    const result = await shrinkOffsetting(ctx, binding(100), { x: 80, r: 50, judgement: startJudgement });
    expect(port.log.length).toBe(0);
    expect(result).toMatchObject({ kind: 'shrunk', x: 80, r: 50, note: 'noNarrowing' });
  });

  it('sends nothing for a pair at the grid minimum and the load value', async () => {
    const { ctx, port } = setup(table(() => 1));
    const result = await shrinkOffsetting(ctx, binding(100), { x: 100, r: 1, judgement: startJudgement });
    expect(port.log.length).toBe(0);
    expect(result).toMatchObject({ kind: 'shrunk', x: 100, r: 1 });
    expect(result).not.toHaveProperty('note');
  });

  it('keeps a pair whose R cannot be reduced because smaller R does not break', async () => {
    const { ctx } = setup(table((_x, r) => (r >= 50 ? 1 : 0)));
    const result = await shrinkOffsetting(ctx, binding(100), { x: 100, r: 50, judgement: startJudgement });
    expect(result).toMatchObject({ kind: 'shrunk', x: 100, r: 50 });
  });

  it('ends with cannotTest when a run cannot be tested', async () => {
    const port = new FakeScenarioPort({ fn: table(() => 1), cannotTestAt: 2 });
    const { ctx: base } = setup(table(() => 1));
    const ctx = new CheckContext({ ...base.deps, port }, 1, 1);
    const result = await shrinkOffsetting(ctx, binding(100), { x: 100, r: 50, judgement: startJudgement });
    expect(result).toEqual({ kind: 'cannotTest', cells: [{ cell: { sheet: 'S', address: 'D1' }, reasons: [{ type: 'unparsable' }] }] });
  });
});
