/**
 * Unit tests for `runCheck`: stale results, pause, failure and exceptions (task 18.2).
 * Requirements 6.3, 15.1 to 15.6 and 17.4.
 *
 * Limits: these tests use the fake port and a fake `isCurrent`. They do not run the reducer, the
 * hook or the real engine, so "the workbook was replaced" is modelled as `isCurrent` turning false
 * for every rule, which is what a cleared rules state does. Whether the console record is the only
 * trace of an exception is checked here with one marker string, not with spec 1's full marker test.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellResult } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleId, RuleSpec } from '../types';
import type { CheckDeps, CheckEvent, PortResult } from './context';
import { runCheck } from './runCheck';

const num = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});

const model: WorkbookModel = {
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('A1', 5), { address: 'B1', kind: 'formula', formula: 'A1*2' }],
    },
  ],
  names: [],
  externalLinks: [],
};
const index = buildCellIndex(model);
const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const probe = { min: 0, max: 3, resolution: 1 };
const value = (n: number): CellResult => ({ kind: 'value', value: n });
const spec: RuleSpec = { kind: 'direction', input: { cell: cell('A1'), probe }, watched: cell('B1') };
const rule = (id: number, revision = 1): Rule => ({ id, revision, spec });

interface Harness {
  deps: CheckDeps;
  events: CheckEvent[];
  port: FakeScenarioPort;
  stale: Set<RuleId>;
  /** Makes `isCurrent` false for every rule, as a replaced workbook does. */
  replaceWorkbook: () => void;
  loading: { gate: Promise<void> | undefined; open: () => void };
}

function harness(portOptions: ConstructorParameters<typeof FakeScenarioPort>[0] = { fn: { rows: [], otherwise: [value(10)] } }): Harness {
  const events: CheckEvent[] = [];
  const stale = new Set<RuleId>();
  let replaced = false;
  const port = new FakeScenarioPort(portOptions);
  const loading: Harness['loading'] = { gate: undefined, open: () => undefined };
  const deps: CheckDeps = {
    port,
    index,
    config: defaultCheckConfig,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => loading.gate ?? Promise.resolve(),
    isLoading: () => loading.gate !== undefined,
    isCurrent: (id) => !replaced && !stale.has(id),
    // A replaced workbook also ends the store's Check (PR #49 review round 1, blocking 3).
    isCheckCurrent: () => !replaced,
    report: (e) => events.push(e),
    checkId: 7,
  };
  return {
    deps,
    events,
    port,
    stale,
    replaceWorkbook: () => {
      replaced = true;
    },
    loading,
  };
}

function holdLoading(h: Harness): void {
  h.loading.gate = new Promise<void>((resolve) => {
    h.loading.open = (): void => {
      h.loading.gate = undefined;
      resolve();
    };
  });
}

const types = (events: readonly CheckEvent[]): string[] => events.map((e) => e.type);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runCheck stale results (task 18.2, Requirement 15 criteria 1 to 3)', () => {
  it('drops only the result of a rule edited mid-check and goes on', async () => {
    const h = harness();
    const original = h.port.run.bind(h.port);
    let calls = 0;
    h.deps = {
      ...h.deps,
      port: {
        run: (request): Promise<PortResult> => {
          calls += 1;
          if (calls === 1) h.stale.add(1);
          return original(request);
        },
      },
    };
    const end = await runCheck(h.deps, [rule(1), rule(2)]);
    expect(end).toBe('finished');
    const checked = h.events.flatMap((e) => (e.type === 'ruleChecked' ? [e.id] : []));
    expect(checked).toEqual([2]);
  });

  it('skips a rule that was removed before its turn, without events for it', async () => {
    const h = harness();
    h.stale.add(1);
    const end = await runCheck(h.deps, [rule(1), rule(2)]);
    expect(end).toBe('finished');
    expect(h.events.flatMap((e) => (e.type === 'ruleStarted' ? [e.id] : []))).toEqual([2]);
  });

  it('ends with stale and sends nothing more when the workbook is replaced', async () => {
    const h = harness({ fn: { rows: [], otherwise: [value(10)] }, lateAt: 1 });
    const pending = runCheck(h.deps, [rule(1), rule(2), rule(3)]);
    await vi.waitFor(() => expect(h.port.log).toHaveLength(1));
    h.replaceWorkbook();
    h.port.release();
    expect(await pending).toBe('stale');
    expect(h.port.log).toHaveLength(1);
    expect(types(h.events)).toEqual(['ruleStarted', 'checkEnded']);
  });

  it('reports nothing after checkEnded', async () => {
    const h = harness();
    await runCheck(h.deps, [rule(1)]);
    const count = h.events.length;
    expect(h.events[count - 1]?.type).toBe('checkEnded');
    expect(types(h.events).filter((t) => t === 'checkEnded')).toHaveLength(1);
  });
});

describe('runCheck pause (task 18.2, Requirement 15 criterion 6)', () => {
  it('reports no pause when the page is not loading', async () => {
    const h = harness();
    await runCheck(h.deps, [rule(1)]);
    expect(types(h.events)).not.toContain('checkPaused');
  });

  it('waits while a file opens, then resumes on the same workbook', async () => {
    const h = harness();
    holdLoading(h);
    const pending = runCheck(h.deps, [rule(1)]);
    await vi.waitFor(() =>
      expect(h.events).toContainEqual({ type: 'checkPaused', checkId: 7, paused: true }),
    );
    expect(h.port.log).toHaveLength(0);
    h.loading.open();
    expect(await pending).toBe('finished');
    expect(h.events).toContainEqual({ type: 'checkPaused', checkId: 7, paused: false });
    expect(h.events.some((e) => e.type === 'ruleChecked' && e.result.status === 'holds')).toBe(true);
  });

  it('ends the Check when the open loaded a new workbook', async () => {
    const h = harness();
    holdLoading(h);
    const pending = runCheck(h.deps, [rule(1), rule(2)]);
    await vi.waitFor(() =>
      expect(h.events).toContainEqual({ type: 'checkPaused', checkId: 7, paused: true }),
    );
    h.replaceWorkbook();
    h.loading.open();
    expect(await pending).toBe('stale');
    expect(h.port.log).toHaveLength(0);
    expect(types(h.events)).not.toContain('ruleChecked');
    expect(h.events[h.events.length - 1]?.type).toBe('checkEnded');
  });
});

describe('runCheck engine failure (task 18.2, Requirement 15 criteria 4 and 5)', () => {
  it('ends with engineFailed, reports no result and never a Holds', async () => {
    const h = harness({ fn: { rows: [], otherwise: [value(10)] }, engineFailAt: 3 });
    const end = await runCheck(h.deps, [rule(1), rule(2)]);
    expect(end).toBe('engineFailed');
    expect(types(h.events)).toEqual(['ruleStarted', 'checkEnded']);
    expect(h.events.some((e) => e.type === 'ruleChecked')).toBe(false);
  });
});

describe('runCheck exceptions (task 18.2, Requirement 17 criterion 4)', () => {
  it('gives the rule Not_Run, logs one record of category and code, and runs the next rule', async () => {
    const marker = 'MARKER-cell-value-8675309';
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const h = harness();
    const original = h.port.run.bind(h.port);
    let calls = 0;
    h.deps = {
      ...h.deps,
      port: {
        run: (request): Promise<PortResult> => {
          calls += 1;
          if (calls === 1) throw new Error(marker);
          return original(request);
        },
      },
    };
    const end = await runCheck(h.deps, [rule(1), rule(2)]);
    expect(end).toBe('finished');

    const results = h.events.flatMap((e) => (e.type === 'ruleChecked' ? [e] : []));
    expect(results.map((e) => [e.id, e.result.status])).toEqual([
      [1, 'notRun'],
      [2, 'holds'],
    ]);
    expect(results[0]?.result.notRun).toEqual({ internal: true });
    expect(results[0]?.result.broken).toBeUndefined();

    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith({ category: 'rules', code: 'rules_exception' });
    expect(JSON.stringify(errors.mock.calls)).not.toContain(marker);
    expect(JSON.stringify(h.events)).not.toContain(marker);
  });

  it('logs nothing when no exception occurs', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const h = harness();
    await runCheck(h.deps, [rule(1)]);
    expect(errors).not.toHaveBeenCalled();
  });
});
