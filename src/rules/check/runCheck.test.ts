/**
 * Unit tests for `runCheck`: order, progress events and yielding (task 18.1).
 * Requirements 6.3, 6.5, 6.6, 6.9 and 6.10.
 *
 * Limit: stale results, pause, engine failure beyond ending the Check, and exceptions are task 18.2
 * and are not tested here.
 */
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleSpec } from '../types';
import type { CheckDeps, CheckEvent } from './context';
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

const goodSpec: RuleSpec = { kind: 'direction', input: { cell: cell('A1'), probe }, watched: cell('B1') };
const badBindingSpec: RuleSpec = { kind: 'direction', input: { cell: cell('Z9'), probe }, watched: cell('B1') };
const brokenSpec: RuleSpec = {
  kind: 'bounds',
  watched: cell('B1'),
  lower: 100,
  upper: 200,
  inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe }],
};

const rule = (id: number, spec: RuleSpec, revision = 1): Rule => ({ id, revision, spec });

function setup(options: { tick?: number } = {}): {
  deps: CheckDeps;
  events: CheckEvent[];
  port: FakeScenarioPort;
  yields: { count: number };
} {
  const events: CheckEvent[] = [];
  const yields = { count: 0 };
  let now = 0;
  const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [value(10)] } });
  const tick = options.tick ?? 0;
  const deps: CheckDeps = {
    port: {
      run: (request) => {
        now += tick;
        return port.run(request);
      },
    },
    index,
    config: defaultCheckConfig,
    clock: () => now,
    yieldToPage: () => {
      yields.count += 1;
      return Promise.resolve();
    },
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: (e) => events.push(e),
    checkId: 4,
  };
  return { deps, events, port, yields };
}

describe('runCheck (task 18.1)', () => {
  it('checks the rules in the given order and ends with finished', async () => {
    const { deps, events } = setup();
    const end = await runCheck(deps, [rule(3, goodSpec), rule(1, goodSpec), rule(2, goodSpec)]);
    expect(end).toBe('finished');
    const started = events.filter((e) => e.type === 'ruleStarted').map((e) => (e.type === 'ruleStarted' ? e.id : -1));
    expect(started).toEqual([3, 1, 2]);
    expect(events.map((e) => e.type)).toEqual([
      'ruleStarted',
      'ruleChecked',
      'ruleStarted',
      'ruleChecked',
      'ruleStarted',
      'ruleChecked',
      'checkEnded',
    ]);
  });

  it('does not stop at a Not_Run or Broken rule', async () => {
    const { deps, events } = setup();
    await runCheck(deps, [rule(1, badBindingSpec), rule(2, brokenSpec), rule(3, goodSpec)]);
    const statuses = events.flatMap((e) => (e.type === 'ruleChecked' ? [[e.id, e.result.status]] : []));
    expect(statuses).toEqual([
      [1, 'notRun'],
      [2, 'broken'],
      [3, 'holds'],
    ]);
  });

  it('carries the check id on every event and the revision on ruleChecked', async () => {
    const { deps, events } = setup();
    await runCheck(deps, [rule(1, goodSpec, 9)]);
    expect(events.every((e) => e.checkId === 4)).toBe(true);
    const checked = events.find((e) => e.type === 'ruleChecked');
    expect(checked?.type === 'ruleChecked' && checked.revision).toBe(9);
    expect(checked?.type === 'ruleChecked' && checked.result.revision).toBe(9);
  });

  it('reports two events per rule plus one end event', async () => {
    const { deps, events } = setup();
    await runCheck(deps, [rule(1, goodSpec), rule(2, badBindingSpec)]);
    expect(events).toHaveLength(5);
    expect(events[events.length - 1]).toEqual({ type: 'checkEnded', checkId: 4 });
  });

  it('with no rules reports only checkEnded', async () => {
    const { deps, events } = setup();
    expect(await runCheck(deps, [])).toBe('finished');
    expect(events).toEqual([{ type: 'checkEnded', checkId: 4 }]);
  });

  it('does not check a rule added to the array during the Check', async () => {
    const { deps, events } = setup();
    const list: Rule[] = [rule(1, goodSpec)];
    const wrapped: CheckDeps = {
      ...deps,
      report: (e): void => {
        deps.report(e);
        if (e.type === 'ruleStarted' && list.length === 1) list.push(rule(2, goodSpec));
      },
    };
    await runCheck(wrapped, list);
    expect(events.filter((e) => e.type === 'ruleStarted')).toHaveLength(1);
  });

  it('yields to the page during a long rule', async () => {
    const { deps, yields } = setup({ tick: 60 });
    await runCheck(deps, [rule(1, goodSpec)]);
    expect(yields.count).toBeGreaterThan(0);
  });

  it('ends with engineFailed and reports no result for the failing rule', async () => {
    const { deps, events } = setup();
    const failing = new FakeScenarioPort({ fn: { rows: [], otherwise: [value(1)] }, engineFailAt: 1 });
    deps.port.run = (r) => failing.run(r);
    const end = await runCheck(deps, [rule(1, goodSpec), rule(2, goodSpec)]);
    expect(end).toBe('engineFailed');
    expect(events.some((e) => e.type === 'ruleChecked')).toBe(false);
  });
});
