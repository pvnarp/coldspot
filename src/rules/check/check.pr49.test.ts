import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleId, RuleResult, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import { CheckContext } from './context';
import type { CheckDeps, CheckEvent, RunPurpose, ScenarioPort } from './context';
import { runCheck } from './runCheck';

// PR #49 review round 1. Each case is worked by hand from Requirements 6, 12, 13 and 15 and design
// Decisions R7 ("Counting") and R10, and the "Pause while a file opens" paragraph.

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const formula = (address: string, text: string): CellModel => ({ address, kind: 'formula', formula: text });
const model: WorkbookModel = {
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('A1', 1), num('A2', 7), formula('B1', 'A1*2'), formula('B2', 'A2*2'), formula('B3', 'B1+B2'),
        num('E1', 0), num('E2', 0), formula('E3', 'E1+E2+A1'),
      ],
    },
  ],
  names: [],
  externalLinks: [],
};
const index = buildCellIndex(model);
const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const value = (n: number): CellResult => ({ kind: 'value', value: n });
const direction: RuleSpec = { kind: 'direction', input: { cell: cell('A1'), probe: { min: 0, max: 3, resolution: 1 } }, watched: cell('B1') };
const missingSheet: RuleSpec = { kind: 'direction', input: { cell: { sheet: 'Gone', address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } }, watched: cell('B1') };
const rule = (id: number, spec: RuleSpec = direction, revision = 1): Rule => ({ id, revision, spec });
const clean: SheetFunction = { rows: [], otherwise: [value(10)] };

function deps(overrides: Partial<CheckDeps> = {}): CheckDeps {
  return {
    port: new FakeScenarioPort({ fn: clean }),
    index,
    config: defaultCheckConfig,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 3,
    ...overrides,
  };
}

const resultOf = (events: readonly CheckEvent[], id: RuleId): RuleResult | undefined =>
  events.flatMap((e) => (e.type === 'ruleChecked' && e.id === id ? [e.result] : []))[0];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PR #49 review round 1, blocking 1: an exception keeps the Scenarios_Tried of the runs sent', () => {
  it('counts the Baseline_Run and the probe that came back before the throw', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = new FakeScenarioPort({ fn: clean });
    let runs = 0;
    const port: ScenarioPort = {
      run: (request) => {
        runs += 1;
        if (runs === 3) throw new Error('boom');
        return fake.run(request);
      },
    };
    const events: CheckEvent[] = [];
    await runCheck(deps({ port, report: (e) => events.push(e) }), [rule(1)]);
    expect(resultOf(events, 1)).toMatchObject({ status: 'notRun', notRun: { internal: true }, scenariosTried: 2 });
  });
});

describe('PR #49 review round 1, blocking 2: nothing is posted while a file opens', () => {
  it('waits again when a second open starts before the Check goes on', async () => {
    let loading = true;
    let open: () => void = () => undefined;
    const gate = (): Promise<void> => new Promise<void>((resolve) => { open = resolve; });
    let wait = gate();
    const postedWhileLoading: number[] = [];
    const fake = new FakeScenarioPort({ fn: clean });
    const port: ScenarioPort = {
      run: (request) => {
        if (loading) postedWhileLoading.push(fake.log.length);
        return fake.run(request);
      },
    };
    const events: CheckEvent[] = [];
    const pending = runCheck(
      deps({ port, isLoading: () => loading, untilNotLoading: () => wait, report: (e) => events.push(e), config: { probeBudget: 0, narrowingCap: 0 } }),
      [rule(1)],
    );
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'checkPaused', checkId: 3, paused: true }));
    // The first open is rejected, and a second open starts in the same turn.
    const first = open;
    wait = gate();
    first();
    await Promise.resolve();
    await Promise.resolve();
    expect(fake.log).toHaveLength(0);
    loading = false;
    open();
    expect(await pending).toBe('finished');
    expect(postedWhileLoading).toEqual([]);
    expect(fake.log).toHaveLength(1);
    const pauses = events.flatMap((e) => (e.type === 'checkPaused' ? [e.paused] : []));
    expect(pauses[pauses.length - 1]).toBe(false);
  });
});

describe('PR #49 review round 1, blocking 3: a Check ends as stale only when the Check itself is no longer current', () => {
  it('finishes, not stale, when its only rule is edited during the Baseline_Run', async () => {
    let revision = 1;
    const fake = new FakeScenarioPort({ fn: clean });
    const port: ScenarioPort = {
      run: (request) => {
        revision = 2;
        return fake.run(request);
      },
    };
    const events: CheckEvent[] = [];
    const end = await runCheck(
      deps({ port, isCurrent: (_id, rev) => rev === revision, report: (e) => events.push(e) }),
      [rule(1)],
    );
    expect(end).toBe('finished');
    expect(events.some((e) => e.type === 'ruleChecked')).toBe(false);
  });

  it('drops a held answer and sends nothing more once the store ended the Check', async () => {
    let checkCurrent = true;
    const fake = new FakeScenarioPort({ fn: clean, lateAt: 2 });
    const events: CheckEvent[] = [];
    const pending = runCheck(
      deps({ port: fake, isCheckCurrent: () => checkCurrent, report: (e) => events.push(e) }),
      [rule(1), rule(2)],
    );
    await vi.waitFor(() => expect(fake.log).toHaveLength(2));
    checkCurrent = false;
    fake.release();
    expect(await pending).toBe('stale');
    expect(fake.log).toHaveLength(2);
    expect(events.some((e) => e.type === 'ruleChecked')).toBe(false);
  });
});

describe('PR #49 review round 1, should fix 1: checkRule returns stale when the revision changed after the last send', () => {
  it('reads isCurrent once more before it returns a result', async () => {
    // The rule turns stale after `send` has read isCurrent once more after the Baseline_Run, so
    // only a read by checkRule itself can see it.
    let calls = 0;
    let callsAtRun = Infinity;
    const fake = new FakeScenarioPort({ fn: clean });
    const port: ScenarioPort = {
      run: (request) => {
        callsAtRun = calls;
        return fake.run(request);
      },
    };
    const result = await checkRule(
      deps({ port, config: { probeBudget: 0, narrowingCap: 0 }, isCurrent: () => { calls += 1; return calls <= callsAtRun + 1; } }),
      rule(1),
    );
    expect(fake.log).toHaveLength(1);
    expect(result).toBe('stale');
  });
});

describe('PR #49 review round 1, should fix 2: a Check of rules that send nothing still yields to the page', () => {
  it('yields between rules when 50 ms have passed', async () => {
    let now = 0;
    let yields = 0;
    const port = new FakeScenarioPort({ fn: clean });
    await runCheck(
      deps({ port, clock: () => (now += 30), yieldToPage: () => { yields += 1; return Promise.resolve(); } }),
      Array.from({ length: 10 }, (_, i) => rule(i + 1, missingSheet)),
    );
    expect(port.log).toHaveLength(0);
    expect(yields).toBeGreaterThan(0);
  });
});

describe('PR #49 review round 1, should fix 3: a ready workbook never shows a pause', () => {
  it('reports no checkPaused when nothing is loading, however untilNotLoading settles', async () => {
    const events: CheckEvent[] = [];
    await runCheck(
      deps({ untilNotLoading: () => Promise.resolve().then(() => undefined), report: (e) => events.push(e) }),
      [rule(1)],
    );
    expect(events.some((e) => e.type === 'checkPaused')).toBe(false);
  });
});

describe('PR #49 review round 1, should fix 4: an exception anywhere in a rule stays inside that rule', () => {
  it('gives Not_Run when isCurrent throws, and the next rule still runs', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let calls = 0;
    const events: CheckEvent[] = [];
    const end = await runCheck(
      deps({
        isCurrent: () => {
          calls += 1;
          if (calls === 1) throw new Error('store');
          return true;
        },
        report: (e) => events.push(e),
      }),
      [rule(1), rule(2)],
    );
    expect(end).toBe('finished');
    expect(resultOf(events, 1)).toMatchObject({ status: 'notRun', notRun: { internal: true } });
    expect(resultOf(events, 2)).toMatchObject({ status: 'holds' });
    expect(events[events.length - 1]?.type).toBe('checkEnded');
    expect(errors).toHaveBeenCalledTimes(1);
  });
});

describe('PR #49 review round 1, should fix 5: tests that pin what they name', () => {
  it('asks isCurrent about the rule\'s own revision', async () => {
    const asked: [RuleId, number][] = [];
    await runCheck(deps({ isCurrent: (id, rev) => { asked.push([id, rev]); return true; } }), [rule(1, direction, 4), rule(2, direction, 9)]);
    expect(asked.length).toBeGreaterThan(2);
    expect(asked.every(([id, rev]) => (id === 1 ? rev === 4 : rev === 9))).toBe(true);
  });

  it('lists a cannot-test Total_Cell first and keeps each cell\'s reasons in engine order', async () => {
    const totals: RuleSpec = {
      kind: 'totals',
      total: cell('B3'),
      rows: [{ sheet: 'Sheet1', range: 'B1:B2' }],
      inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } }],
    };
    const port = new FakeScenarioPort({
      fn: {
        rows: [],
        otherwise: [
          { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] },
          value(2),
          { kind: 'cannotTest', reasons: [{ type: 'oneCellLookup' }, { type: 'unparsable' }] },
        ],
      },
    });
    const result = await checkRule(deps({ port }), rule(1, totals));
    expect(result).toMatchObject({
      status: 'cantTest',
      cantTest: {
        cells: [
          { cell: cell('B3'), reasons: [{ type: 'unparsable' }] },
          { cell: cell('B2'), reasons: [{ type: 'oneCellLookup' }, { type: 'unparsable' }] },
        ],
      },
    });
  });

  describe('Offsetting', () => {
    // Base grid 0 to 4, load 1. The probes try X 1, 0 and 4 first. Breaks for every X of 3 or more.
    const offsetting: RuleSpec = {
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: cell('E3'),
      base: { cell: cell('A1'), probe: { min: 0, max: 4, resolution: 1 } },
      refund: cell('E1'),
      rebooking: cell('E2'),
      refundAmount: { min: 1, max: 2, resolution: 1 },
    };
    const breaksFrom3: SheetFunction = {
      rows: [3, 4].flatMap((x) => [1, 2].map((r) => ({
        when: [{ sheet: 'Sheet1', address: 'A1', value: x }, { sheet: 'Sheet1', address: 'E1', value: -r }, { sheet: 'Sheet1', address: 'E2', value: r }],
        then: [value(999)],
      }))),
      otherwise: [value(100)],
    };
    const shape = (request: ScenarioRequest): string => {
      const get = (address: string): unknown => request.inputs.find((a) => a.address === address)?.value;
      return request.inputs.length === 0 ? 'none' : `${String(get('A1'))},${String(get('E1') ?? 0)},${String(get('E2') ?? 0)}`;
    };

    it('narrows a break found at X 4 to X 3 and sends each Reference once, as a Reference', async () => {
      const asked: [string, RunPurpose][] = [];
      const send = CheckContext.prototype.send;
      vi.spyOn(CheckContext.prototype, 'send').mockImplementation(function (this: CheckContext, request, purpose) {
        asked.push([shape(request), purpose]);
        return send.call(this, request, purpose);
      });
      const port = new FakeScenarioPort({ fn: breaksFrom3 });
      const result = await checkRule(deps({ port }), rule(1, offsetting));
      expect(result).toMatchObject({ status: 'broken', broken: { inputs: [{ value: 3 }, { value: -1 }, { value: 1 }] } });
      const zero = asked.filter(([s]) => s.endsWith(',0,0'));
      expect(new Set(zero.map(([s]) => s)).size).toBe(zero.length);
      expect(asked.filter(([s, p]) => p === 'probe' && s.endsWith(',0,0'))).toEqual([]);
    });

    it('sends one more changed run at a cached X when exactly one run of budget remains', async () => {
      const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [value(100)] } });
      const result = await checkRule(deps({ port, config: { probeBudget: 3, narrowingCap: 0 } }), rule(1, offsetting));
      expect(port.log.map(shape)).toEqual(['none', '1,0,0', '1,-1,1', '1,-2,2']);
      expect(result).toMatchObject({ status: 'holds', scenariosTried: 4 });
    });
  });
});
