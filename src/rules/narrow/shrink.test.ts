/**
 * Unit tests for shrinking (task 14.5), with the fake scenario port and table functions.
 * Requirements 10.6, 11.1, 11.2, 11.6, 11.10 and 11.11.
 */
import { describe, expect, it } from 'vitest';
import type { CellResult, InputAssignment } from '../../model/results';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { CheckContext } from '../check/context';
import type { CheckDeps } from '../check/context';
import { judgeBounds } from '../compare/judge';
import { toObserved } from '../compare/observed';
import { defaultCheckConfig } from '../types';
import type { CheckConfig, ResolvedInput, Scenario } from '../types';
import { shrinkScenario } from './shrink';
import type { BrokenJudgement, ScenarioJudge, ShrinkBinding } from './shrink';

const num = (value: number): CellResult => ({ kind: 'value', value });
const watched = { sheet: 'S', address: 'B1' };

function input(address: string): ResolvedInput {
  return {
    cell: { sheet: 'S', address },
    load: 0,
    probe: { min: 0, max: 100, resolution: 1 },
  };
}

function boundsBinding(addresses: string[]): ShrinkBinding {
  return { kind: 'bounds', watched, lower: 0, upper: 10, inputs: addresses.map(input) };
}

const boundsJudge: ScenarioJudge = {
  outputs: [watched],
  judge: (results) => {
    const first = results[0];
    if (first === undefined) return 'cannotTest';
    const observed = toObserved(first);
    return observed === 'cannotTest' ? 'cannotTest' : judgeBounds(observed, 0, 10);
  },
};

const startJudgement: BrokenJudgement = {
  broken: true,
  expected: { kind: 'between', lower: 0, upper: 10 },
  actual: { kind: 'number', value: 50 },
};

function when(address: string, value: number | string): InputAssignment {
  return { sheet: 'S', address, value };
}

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

function threeCells(): { binding: ShrinkBinding; start: Scenario } {
  return {
    binding: boundsBinding(['A1', 'A2', 'A3']),
    start: { slots: [5, 7, 9], ref: [0, 0, 0] },
  };
}

describe('shrinkScenario: reset pass', () => {
  it('keeps only the two cells that the break needs', async () => {
    const { binding, start } = threeCells();
    const fn: SheetFunction = {
      rows: [{ when: [when('A1', 5), when('A2', 7)], then: [num(50)] }],
      otherwise: [num(5)],
    };
    const { ctx } = setup(fn);
    const result = await shrinkScenario(ctx, binding, start, boundsJudge, startJudgement);
    expect(result).toMatchObject({ kind: 'shrunk', scenario: { slots: [5, 7, 0] } });
    expect(result).not.toHaveProperty('note');
  });

  it('reduces to one cell and then toward its load value when every reset still breaks', async () => {
    const { binding, start } = threeCells();
    const { ctx } = setup({ rows: [], otherwise: [num(50)] });
    const result = await shrinkScenario(ctx, binding, start, boundsJudge, startJudgement);
    expect(result).toMatchObject({ kind: 'shrunk', scenario: { slots: [1, 0, 0] } });
  });

  it('never runs the load scenario', async () => {
    const binding = boundsBinding(['A1']);
    const { ctx, port } = setup({ rows: [], otherwise: [num(50)] });
    await shrinkScenario(ctx, binding, { slots: [3], ref: [0] }, boundsJudge, startJudgement);
    expect(port.log.every((r) => r.inputs.length > 0)).toBe(true);
  });
});

describe('shrinkScenario: distance pass', () => {
  /** Breaks at 75 and above, and at 40 alone. It is not monotone. */
  function nonMonotone(): SheetFunction {
    const rows = [];
    for (let x = 1; x <= 100; x += 1) {
      rows.push({ when: [when('A1', x)], then: [num(x >= 75 || x === 40 ? 50 : 5)] });
    }
    return { rows, otherwise: [num(5)] };
  }

  it('does not assume one crossing and ends on a breaking value beside a non-breaking one', async () => {
    const binding = boundsBinding(['A1']);
    const { ctx, port } = setup(nonMonotone());
    const result = await shrinkScenario(
      ctx,
      binding,
      { slots: [90], ref: [0] },
      boundsJudge,
      startJudgement,
    );
    expect(result).toMatchObject({ kind: 'shrunk', scenario: { slots: [75] } });
    const ran = port.log.map((r) => r.inputs[0]?.value);
    expect(ran).toContain(74);
    expect(ran).not.toContain(40);
  });

  it('is deterministic: the same start gives the same runs', async () => {
    const binding = boundsBinding(['A1']);
    const a = setup(nonMonotone());
    const b = setup(nonMonotone());
    const start: Scenario = { slots: [90], ref: [0] };
    await shrinkScenario(a.ctx, binding, start, boundsJudge, startJudgement);
    await shrinkScenario(b.ctx, binding, start, boundsJudge, startJudgement);
    expect(a.port.log).toEqual(b.port.log);
  });

  it('applies only the reset pass to a text slot', async () => {
    const binding = boundsBinding(['A1', 'A2']);
    const fn: SheetFunction = {
      rows: [{ when: [when('A1', 'abc'), when('A2', 50)], then: [num(50)] }],
      otherwise: [num(5)],
    };
    const { ctx, port } = setup(fn);
    const result = await shrinkScenario(
      ctx,
      binding,
      { slots: ['abc', 50], ref: ['', 0] },
      boundsJudge,
      startJudgement,
    );
    expect(result).toMatchObject({ kind: 'shrunk', scenario: { slots: ['abc', 50] } });
    for (const request of port.log) {
      for (const a of request.inputs) {
        if (a.address === 'A1') expect(a.value).toBe('abc');
      }
    }
  });
});

describe('shrinkScenario: Resort swaps', () => {
  const resort: ShrinkBinding = {
    kind: 'resort',
    watched,
    block: {
      sheet: 'S',
      topLeft: 'A1',
      bottomRight: 'A4',
      rows: 4,
      cols: 1,
      cells: ['A1', 'A2', 'A3', 'A4'].map((address) => ({ sheet: 'S', address })),
      loads: [1, 2, 3, 4].map((value) => ({ type: 'number', value })),
    },
  };

  it('puts rows back by swaps while the break stays', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [when('A1', 2)], then: [num(50)] }],
      otherwise: [num(5)],
    };
    const { ctx, port } = setup(fn);
    const result = await shrinkScenario(
      ctx,
      resort,
      { slots: [2, 1, 4, 3], ref: [1, 2, 3, 4] },
      boundsJudge,
      startJudgement,
    );
    expect(result).toMatchObject({ kind: 'shrunk', scenario: { slots: [2, 1, 3, 4] } });
    const cells = new Set(['A1', 'A2', 'A3', 'A4']);
    expect(port.log.every((r) => r.inputs.every((a) => cells.has(a.address)))).toBe(true);
  });
});

describe('shrinkScenario: cap', () => {
  const fn: SheetFunction = { rows: [], otherwise: [num(50)] };

  it('sends nothing with a cap of 0 and gives the note noNarrowing', async () => {
    const { binding, start } = threeCells();
    const { ctx, port } = setup(fn, { probeBudget: 0, narrowingCap: 0 });
    const result = await shrinkScenario(ctx, binding, start, boundsJudge, startJudgement);
    expect(port.log).toHaveLength(0);
    expect(result).toMatchObject({ kind: 'shrunk', scenario: start, note: 'noNarrowing' });
  });

  it('stops at the cap with capRanOut and reports a breaking scenario no larger than the start', async () => {
    const { binding, start } = threeCells();
    const { ctx, port } = setup(fn, { probeBudget: 2, narrowingCap: 2 });
    const result = await shrinkScenario(ctx, binding, start, boundsJudge, startJudgement);
    expect(port.log).toHaveLength(2);
    expect(ctx.counts.narrowing).toBe(2);
    expect(result).toMatchObject({ kind: 'shrunk', note: 'capRanOut', scenario: { slots: [5, 0, 0] } });
  });

  it('gives no note when the search finishes within the cap', async () => {
    // The fixture breaks (50) for every A1 above 0, so the start [3] breaks as its judgement says,
    // and the one narrowing run at 1 breaks too (PR #48 review round 1, should fix 6: the first
    // version always answered 5, inside the bounds).
    const binding = boundsBinding(['A1']);
    const fn: SheetFunction = {
      rows: [1, 2, 3].map((x) => ({ when: [when('A1', x)], then: [num(50)] })),
      otherwise: [num(5)],
    };
    const { ctx, port } = setup(fn, { probeBudget: 3, narrowingCap: 3 });
    const result = await shrinkScenario(
      ctx,
      binding,
      { slots: [3], ref: [0] },
      boundsJudge,
      startJudgement,
    );
    // toStrictEqual also fails on `note: undefined` (PR #48 review round 2, should fix 4).
    expect(result).toStrictEqual({ kind: 'shrunk', scenario: { slots: [1], ref: [0] }, judgement: startJudgement });
    expect(port.log.map((q) => q.inputs[0]?.value)).toEqual([1]);
  });
});

describe('shrinkScenario: stops', () => {
  it('ends with cannotTest when a run cannot be tested', async () => {
    const { binding, start } = threeCells();
    const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [num(50)] }, cannotTestAt: 1 });
    const { ctx } = setup({ rows: [], otherwise: [num(50)] });
    const withPort = new CheckContext({ ...ctx.deps, port }, 1, 1);
    const result = await shrinkScenario(withPort, binding, start, boundsJudge, startJudgement);
    expect(result).toEqual({ kind: 'cannotTest', cells: [{ cell: watched, reasons: [{ type: 'unparsable' }] }] });
  });

  it('ends with engineFailed when the engine fails', async () => {
    const { binding, start } = threeCells();
    const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [num(50)] }, engineFailAt: 1 });
    const { ctx } = setup({ rows: [], otherwise: [num(50)] });
    const withPort = new CheckContext({ ...ctx.deps, port }, 1, 1);
    const result = await shrinkScenario(withPort, binding, start, boundsJudge, startJudgement);
    expect(result).toEqual({ kind: 'engineFailed' });
  });
});
