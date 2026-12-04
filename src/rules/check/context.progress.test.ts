import { describe, expect, it } from 'vitest';
import type { ScenarioRequest } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { buildCellIndex } from '../cellIndex';
import { defaultCheckConfig } from '../types';
import { CheckContext, PROGRESS_INTERVAL_MS } from './context';
import type { CheckDeps, CheckEvent, PortResult } from './context';

// Requirement 30.7. Limit: a fake clock and a fake port; no engine and no worker run here.

const model: WorkbookModel = { fileName: 'x.xlsx', date1904: false, sheets: [], names: [], externalLinks: [] };
const ok: PortResult = { kind: 'outcome', outcome: { results: [{ kind: 'value', value: 1 }], runDurationMs: 0 } };
const req = (value: number): ScenarioRequest => ({
  inputs: [{ sheet: 'S', address: 'A1', value }],
  outputs: [{ sheet: 'S', address: 'B1' }],
});

function setup(current = true): { ctx: CheckContext; events: CheckEvent[]; tick: (ms: number) => void } {
  let now = 1000;
  const events: CheckEvent[] = [];
  const deps: CheckDeps = {
    port: { run: () => Promise.resolve(ok) },
    index: buildCellIndex(model),
    config: defaultCheckConfig,
    clock: () => now,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => current,
    isCheckCurrent: () => true,
    report: (e) => {
      events.push(e);
    },
    checkId: 4,
  };
  return { ctx: new CheckContext(deps, 9, 0), events, tick: (ms) => (now += ms) };
}

const progress = (events: CheckEvent[]): CheckEvent[] => events.filter((e) => e.type === 'ruleProgress');

describe('CheckContext progress (Requirement 30.7)', () => {
  it('reports nothing while less than the interval has passed', async () => {
    const { ctx, events, tick } = setup();
    for (let i = 0; i < 50; i += 1) {
      tick(1);
      await ctx.send(req(i), 'probe');
    }
    expect(progress(events)).toEqual([]);
  });

  it('reports the scenarios sent so far and the budget once the interval has passed', async () => {
    const { ctx, events, tick } = setup();
    await ctx.send(req(0), 'baseline');
    tick(PROGRESS_INTERVAL_MS);
    await ctx.send(req(1), 'probe');
    expect(progress(events)).toEqual([
      { type: 'ruleProgress', checkId: 4, id: 9, tried: 2, total: defaultCheckConfig.probeBudget },
    ]);
  });

  it('reports at most once for each interval, however many scenarios run in it', async () => {
    const { ctx, events, tick } = setup();
    for (let i = 0; i < 1000; i += 1) {
      tick(1);
      await ctx.send(req(i), 'probe');
    }
    // 1,000 ms at 1 ms for each scenario with a 100 ms interval: 10 reports, not 1,000.
    expect(progress(events)).toHaveLength(10);
    const tried = progress(events).map((e) => (e.type === 'ruleProgress' ? e.tried : -1));
    expect(tried).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  });

  it('carries only counts, never a cell value', async () => {
    const { ctx, events, tick } = setup();
    tick(PROGRESS_INTERVAL_MS);
    await ctx.send(req(123456), 'probe');
    expect(Object.keys(progress(events)[0] ?? {}).sort()).toEqual(['checkId', 'id', 'total', 'tried', 'type']);
  });

  it('reports nothing for a rule that is no longer current', async () => {
    const { ctx, events, tick } = setup(false);
    tick(PROGRESS_INTERVAL_MS);
    await ctx.send(req(1), 'probe');
    expect(progress(events)).toEqual([]);
  });

  it('does not count a Narrowing run in the tried count', async () => {
    const { ctx, events, tick } = setup();
    await ctx.send(req(0), 'narrowing');
    tick(PROGRESS_INTERVAL_MS);
    await ctx.send(req(1), 'probe');
    expect(progress(events)[0]).toMatchObject({ tried: 1 });
  });
});
