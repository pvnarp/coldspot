/**
 * Unit tests for the run context (task 13.4), with a fake clock and a fake port written here.
 * Requirements 6.6, 7.3, 8.3, 8.5 and 15.3.
 */
import { describe, expect, it } from 'vitest';
import type { ScenarioRequest } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { buildCellIndex } from '../cellIndex';
import { defaultCheckConfig } from '../types';
import { CheckContext, RunCache, YIELD_INTERVAL_MS } from './context';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const emptyModel: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [],
  names: [],
  externalLinks: [],
};

const okResult: PortResult = {
  kind: 'outcome',
  outcome: { results: [{ kind: 'value', value: 1 }], runDurationMs: 0 },
};

function req(value: number, address = 'A1'): ScenarioRequest {
  return {
    inputs: [{ sheet: 'S', address, value }],
    outputs: [{ sheet: 'S', address: 'B1' }],
  };
}

interface Harness {
  deps: CheckDeps;
  sent: ScenarioRequest[];
  yields: number[];
  setNow: (n: number) => void;
  setCurrent: (b: boolean) => void;
  setLoading: (release: Promise<void> | null) => void;
  events: string[];
}

function harness(portImpl?: (r: ScenarioRequest) => Promise<PortResult>): Harness {
  let now = 0;
  let current = true;
  let loading: Promise<void> | null = null;
  const sent: ScenarioRequest[] = [];
  const yields: number[] = [];
  const events: string[] = [];
  const port: ScenarioPort = {
    run: (r) => {
      sent.push(r);
      return portImpl ? portImpl(r) : Promise.resolve(okResult);
    },
  };
  const deps: CheckDeps = {
    port,
    index: buildCellIndex(emptyModel),
    config: defaultCheckConfig,
    clock: () => now,
    yieldToPage: () => {
      yields.push(now);
      return Promise.resolve();
    },
    untilNotLoading: () => {
      events.push('wait');
      // The phase leaves loading when the open settles (PR #49 review round 1, blocking 2: `send`
      // now reads `isLoading` again after each wait).
      return (loading ?? Promise.resolve()).then(() => {
        loading = null;
      });
    },
    isLoading: () => loading !== null,
    isCurrent: () => current,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
  return {
    deps,
    sent,
    yields,
    events,
    setNow: (n) => {
      now = n;
    },
    setCurrent: (b) => {
      current = b;
    },
    setLoading: (p) => {
      loading = p;
    },
  };
}

describe('RunCache', () => {
  it('keys by sorted assignments, so assignment order does not matter', () => {
    const a: ScenarioRequest = {
      inputs: [
        { sheet: 'S', address: 'A1', value: 1 },
        { sheet: 'S', address: 'A2', value: 2 },
      ],
      outputs: [{ sheet: 'S', address: 'B1' }],
    };
    const b: ScenarioRequest = { inputs: [...a.inputs].reverse(), outputs: a.outputs };
    expect(RunCache.keyOf(a)).toBe(RunCache.keyOf(b));
  });

  it('keeps apart a number and the text of the same digits, and different outputs', () => {
    const num = req(1);
    const text: ScenarioRequest = { ...num, inputs: [{ sheet: 'S', address: 'A1', value: '1' }] };
    expect(RunCache.keyOf(num)).not.toBe(RunCache.keyOf(text));
    const other: ScenarioRequest = { ...num, outputs: [{ sheet: 'S', address: 'B2' }] };
    expect(RunCache.keyOf(num)).not.toBe(RunCache.keyOf(other));
  });
});

describe('CheckContext.send', () => {
  it('does not send a cached request twice and does not count it', async () => {
    const h = harness();
    const ctx = new CheckContext(h.deps, 1, 0);
    const first = await ctx.send(req(5), 'probe');
    const second = await ctx.send(req(5), 'narrowing');
    expect(h.sent).toHaveLength(1);
    expect(first).toMatchObject({ kind: 'outcome', cached: false });
    expect(second).toMatchObject({ kind: 'outcome', cached: true });
    expect(ctx.counts).toEqual({ baseline: 0, probe: 1, reference: 0, narrowing: 0 });
  });

  it('sends nothing for a stale rule', async () => {
    const h = harness();
    h.setCurrent(false);
    const ctx = new CheckContext(h.deps, 1, 0);
    expect(await ctx.send(req(1), 'probe')).toEqual({ kind: 'stale' });
    expect(h.sent).toHaveLength(0);
    expect(ctx.counts).toEqual({ baseline: 0, probe: 0, reference: 0, narrowing: 0 });
  });

  it('sends nothing when the rule turns stale while waiting', async () => {
    const h = harness();
    let release: () => void = () => undefined;
    h.setLoading(new Promise<void>((r) => (release = r)));
    const ctx = new CheckContext(h.deps, 1, 0);
    const pending = ctx.send(req(1), 'probe');
    h.setCurrent(false);
    release();
    expect(await pending).toEqual({ kind: 'stale' });
    expect(h.sent).toHaveLength(0);
  });

  it('waits while a file is loading, then sends', async () => {
    const h = harness();
    let release: () => void = () => undefined;
    h.setLoading(new Promise<void>((r) => (release = r)));
    const ctx = new CheckContext(h.deps, 1, 0);
    const pending = ctx.send(req(1), 'probe');
    await Promise.resolve();
    await Promise.resolve();
    expect(h.sent).toHaveLength(0);
    expect(h.events).toEqual(['wait']);
    release();
    expect(await pending).toMatchObject({ kind: 'outcome' });
    expect(h.sent).toHaveLength(1);
  });

  it('throws when a second send starts before the first settles', async () => {
    let finish: (r: PortResult) => void = () => undefined;
    let calls = 0;
    const h = harness(() => {
      calls += 1;
      if (calls > 1) return Promise.resolve(okResult);
      return new Promise<PortResult>((r) => (finish = r));
    });
    const ctx = new CheckContext(h.deps, 1, 0);
    const first = ctx.send(req(1), 'probe');
    // Let the first send reach the port, so `finish` is the real resolver.
    for (let i = 0; i < 5 && h.sent.length === 0; i += 1) await Promise.resolve();
    expect(h.sent).toHaveLength(1);
    await expect(ctx.send(req(2), 'probe')).rejects.toThrow(/second send/);
    finish(okResult);
    await first;
    // The guard clears once the first send settles.
    await expect(ctx.send(req(3), 'probe')).resolves.toMatchObject({ kind: 'outcome' });
  });

  it('yields at 50 ms since the last yield and not before', async () => {
    const h = harness();
    const ctx = new CheckContext(h.deps, 1, 0);
    h.setNow(YIELD_INTERVAL_MS - 1);
    await ctx.send(req(1), 'probe');
    expect(h.yields).toEqual([]);
    h.setNow(YIELD_INTERVAL_MS);
    await ctx.send(req(2), 'probe');
    expect(h.yields).toEqual([YIELD_INTERVAL_MS]);
    h.setNow(YIELD_INTERVAL_MS + 10);
    await ctx.send(req(3), 'probe');
    expect(h.yields).toEqual([YIELD_INTERVAL_MS]);
    h.setNow(2 * YIELD_INTERVAL_MS);
    await ctx.send(req(4), 'probe');
    expect(h.yields).toEqual([YIELD_INTERVAL_MS, 2 * YIELD_INTERVAL_MS]);
  });

  it('counts probe, Reference and narrowing runs separately', async () => {
    const h = harness();
    const ctx = new CheckContext(h.deps, 1, 0);
    await ctx.send(req(1), 'probe');
    await ctx.send(req(2), 'probe');
    await ctx.send(req(3), 'reference');
    await ctx.send(req(4), 'narrowing');
    await ctx.send(req(5), 'narrowing');
    await ctx.send(req(6), 'narrowing');
    expect(ctx.counts).toEqual({ baseline: 0, probe: 2, reference: 1, narrowing: 3 });
  });

  it('passes a rejection through and caches it', async () => {
    const rejected: PortResult = { kind: 'rejected', rejection: { code: 'no_workbook' } };
    const h = harness(() => Promise.resolve(rejected));
    const ctx = new CheckContext(h.deps, 1, 0);
    expect(await ctx.send(req(1), 'probe')).toMatchObject({ kind: 'rejected', cached: false });
    expect(await ctx.send(req(1), 'probe')).toMatchObject({ kind: 'rejected', cached: true });
    expect(h.sent).toHaveLength(1);
  });

  it('reports an engine failure, counts nothing wrongly and does not cache it', async () => {
    const h = harness(() => Promise.resolve<PortResult>({ kind: 'engineFailed' }));
    const ctx = new CheckContext(h.deps, 1, 0);
    expect(await ctx.send(req(1), 'probe')).toEqual({ kind: 'engineFailed' });
    await ctx.send(req(1), 'probe');
    expect(h.sent).toHaveLength(2);
  });

  it('reports stale when the rule changes during a run', async () => {
    const h = harness(() => {
      h.setCurrent(false);
      return Promise.resolve(okResult);
    });
    const ctx = new CheckContext(h.deps, 1, 0);
    expect(await ctx.send(req(1), 'probe')).toEqual({ kind: 'stale' });
  });
});
