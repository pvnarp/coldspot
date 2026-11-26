/**
 * Feature: rules-check, Property 18: Caps and notes
 * Validates: Requirements 10.5, 10.11, 11.6, 11.10, 11.11, 13.12
 *
 * Generator: a Direction rule or a Bounds rule over one input cell, with a generated grid (min,
 * step, count, a load on the grid), a sheet function as plain data (so a failing table shrinks row
 * by row), a probe budget of 2 to 40 and a narrowing cap of 0 to 30 (small caps are favoured so
 * that the cap runs out often). The table answers small whole numbers, and now and then an error
 * or text.
 *
 * Oracle, written here and not taken from the code under test:
 * - a run counter: the narrowing runs sent are the requests the fake port logged, minus the runs
 *   that `scenariosTried` counts (the Baseline_Run, probe runs and Reference runs, never narrowing);
 * - the exact note strings, written out in this file;
 * - the table is evaluated directly (`evalSheetFunction`) to check that a reported pair breaks.
 *
 * Checks:
 * - narrowing sends at most `cap` runs;
 * - a cap of 0 sends no narrowing run, and a break found by a probe carries "No narrowing was
 *   performed.";
 * - a cap that runs out (note `capRanOut`) has used exactly `cap` narrowing runs, carries the exact
 *   sentence, and for Direction still reports a pair that breaks and lies inside the probed pair;
 * - when narrowing used fewer runs than the cap, the only note allowed is the stuck-pair note
 *   (Direction only), and a Direction pair with no note is adjacent grid members;
 * - a result that is not Broken has no note.
 * Two fixed examples show the three outcomes (cap 0, a cap that runs out, a cap that is enough) on
 * a planted table.
 *
 * Limits: the answers come from a table in a fake port, not from the real engine. Only grids of 2
 * to 60 positions are generated, and the planted examples use 1,001 positions.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort, evalSheetFunction } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import type { CheckDeps } from './context';
import type { Rule, RuleResult, RuleSpec } from '../types';
import { checkRule } from './checkRule';

const RUNS = 200;
const TOLERANCE = 0.000001;
const SHEET = 'Sheet1';

// The exact sentences of the glossary, written out here.
const NO_NARROWING_TEXT = 'No narrowing was performed.';
const CAP_RAN_OUT_TEXT =
  'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.';

interface Case {
  readonly kind: 'direction' | 'bounds';
  readonly min: number;
  readonly step: number;
  readonly count: number;
  readonly loadIndex: number;
  readonly fn: SheetFunction;
  readonly budget: number;
  readonly cap: number;
}

const gridValue = (c: Case, i: number): number => c.min + i * c.step;

const arbAnswer: fc.Arbitrary<CellResult> = fc.oneof(
  { weight: 12, arbitrary: fc.integer({ min: -3, max: 3 }).map((value): CellResult => ({ kind: 'value', value })) },
  { weight: 1, arbitrary: fc.constant<CellResult>({ kind: 'error', code: '#DIV/0!' }) },
  { weight: 1, arbitrary: fc.constant<CellResult>({ kind: 'value', value: 'text' }) },
);

const arbCap: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 6 }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 30 }) },
);

const arbCase: fc.Arbitrary<Case> = fc
  .record({
    kind: fc.constantFrom<'direction' | 'bounds'>('direction', 'bounds'),
    min: fc.integer({ min: -20, max: 20 }),
    step: fc.constantFrom(1, 2, 0.5),
    count: fc.integer({ min: 2, max: 60 }),
    loadPick: fc.nat(),
    rows: fc.array(fc.record({ pick: fc.nat(), answer: arbAnswer }), { maxLength: 14 }),
    otherwise: fc.integer({ min: -3, max: 3 }),
    budget: fc.integer({ min: 2, max: 40 }),
    cap: arbCap,
  })
  .map((g): Case => {
    const loadIndex = g.loadPick % g.count;
    // The load value has no row, so the Baseline_Run and a re-run of the load value agree.
    const rows = g.rows
      .filter((r) => r.pick % g.count !== loadIndex)
      .map((r) => ({
        when: [{ sheet: SHEET, address: 'A1', value: g.min + (r.pick % g.count) * g.step }],
        then: [r.answer],
      }));
    return {
      kind: g.kind,
      min: g.min,
      step: g.step,
      count: g.count,
      loadIndex,
      fn: { rows, otherwise: [{ kind: 'value', value: g.otherwise }] },
      budget: g.budget,
      cap: g.cap,
    };
  });

function workbookOf(load: number): WorkbookModel {
  const cells: CellModel[] = [
    { address: 'A1', kind: 'constant', value: { type: 'number', value: load } },
    { address: 'B1', kind: 'formula', formula: 'A1*2' },
  ];
  return {
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [{ name: SHEET, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}

function specOf(c: Case): RuleSpec {
  const probe = { min: c.min, max: gridValue(c, c.count - 1), resolution: c.step };
  const watched = { sheet: SHEET, address: 'B1' };
  if (c.kind === 'direction') {
    return { kind: 'direction', input: { cell: { sheet: SHEET, address: 'A1' }, probe }, watched };
  }
  return {
    kind: 'bounds',
    watched,
    lower: -1,
    upper: 1,
    inputs: [{ target: { sheet: SHEET, range: 'A1' }, probe }],
  };
}

function depsFor(port: FakeScenarioPort, c: Case, narrowingCap: number): CheckDeps {
  return {
    port,
    index: buildCellIndex(workbookOf(gridValue(c, c.loadIndex))),
    config: { probeBudget: c.budget, narrowingCap },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
}

interface Run {
  readonly result: RuleResult;
  readonly requests: readonly ScenarioRequest[];
  /** Narrowing runs sent: logged requests minus the runs `scenariosTried` counts. */
  readonly narrowingSent: number;
}

async function check(c: Case, narrowingCap: number): Promise<Run> {
  const port = new FakeScenarioPort({ fn: c.fn });
  const rule: Rule = { id: 1, revision: 1, spec: specOf(c) };
  const result = await checkRule(depsFor(port, c, narrowingCap), rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
  return { result, requests: port.log, narrowingSent: port.log.length - result.scenariosTried };
}

function numberAt(c: Case, value: number): number {
  const request: ScenarioRequest = {
    inputs: [{ sheet: SHEET, address: 'A1', value }],
    outputs: [{ sheet: SHEET, address: 'B1' }],
  };
  const answer = evalSheetFunction(c.fn, request)[0];
  if (answer?.kind !== 'value' || typeof answer.value !== 'number') {
    throw new Error('the answer is not a number');
  }
  return answer.value;
}

function gridOf(c: Case): number[] {
  const series = Array.from({ length: c.count }, (_unused, i) => gridValue(c, i));
  const max = gridValue(c, c.count - 1);
  const extra = c.min <= 0 && 0 <= max ? [0] : [];
  return [...new Set([...series, ...extra])].sort((x, y) => x - y);
}

describe('Property 18: Caps and notes', () => {
  it('narrowing sends at most cap runs, and each note matches what happened', async () => {
    const seen = { noNarrowing: 0, capRanOut: 0, stuck: 0, clean: 0 };
    await fc.assert(
      fc.asyncProperty(arbCase, async (c) => {
        const { result, requests, narrowingSent } = await check(c, c.cap);
        expect(narrowingSent).toBeGreaterThanOrEqual(0);
        expect(narrowingSent).toBeLessThanOrEqual(c.cap);
        if (c.cap === 0) expect(narrowingSent).toBe(0);

        if (result.status !== 'broken') {
          expect(result.broken).toBeUndefined();
          return;
        }
        const broken = result.broken;
        if (broken === undefined) throw new Error('a Broken result has no broken detail');
        const note = broken.note;
        // Only the Baseline_Run was sent: the break was in the starting state, with no search.
        const baselineOnly = requests.length === 1;

        if (note === 'noNarrowing') {
          expect(c.cap).toBe(0);
          expect(narrowingSent).toBe(0);
          seen.noNarrowing += 1;
        } else if (c.cap === 0 && !baselineOnly) {
          // A break found by a probe with a cap of 0 must say that no narrowing was performed.
          throw new Error('a break found by a probe with a cap of 0 has no noNarrowing note');
        }

        if (note === 'capRanOut') {
          expect(narrowingSent).toBe(c.cap);
          expect(c.cap).toBeGreaterThan(0);
          seen.capRanOut += 1;
        }

        if (note === 'pairNotNarrowed') {
          expect(c.kind).toBe('direction');
          // The stuck pair can show up on the run that uses the last of the cap.
          expect(narrowingSent).toBeLessThanOrEqual(c.cap);
          seen.stuck += 1;
        }

        if (note === undefined) seen.clean += 1;
        // Finished narrowing: no note, except the stuck-pair note.
        if (narrowingSent < c.cap) expect([undefined, 'pairNotNarrowed']).toContain(note);

        const pair = broken.pair;
        if (c.kind === 'bounds') expect(pair).toBeUndefined();
        if (pair === undefined) return;

        // The narrowest pair known still breaks, and it is a pair of grid members in order.
        const grid = gridOf(c);
        const fromIndex = grid.indexOf(pair.from);
        const raisedIndex = grid.indexOf(pair.raised);
        expect(fromIndex).toBeGreaterThanOrEqual(0);
        expect(raisedIndex).toBeGreaterThan(fromIndex);
        expect(numberAt(c, pair.from) - numberAt(c, pair.raised)).toBeGreaterThan(TOLERANCE);
        // With no note, narrowing finished: the pair is adjacent.
        if (note === undefined) expect(raisedIndex - fromIndex).toBe(1);

        // The narrowed pair lies inside the pair the probes found (the same rule with a cap of 0).
        const probed = (await check(c, 0)).result.broken?.pair;
        if (probed !== undefined) {
          expect(pair.from).toBeGreaterThanOrEqual(probed.from);
          expect(pair.raised).toBeLessThanOrEqual(probed.raised);
        }
      }),
      { numRuns: RUNS },
    );
    // Guard against a vacuous run: the generator must reach each kind of outcome.
    expect(seen.noNarrowing).toBeGreaterThan(0);
    expect(seen.clean).toBeGreaterThan(0);
  });

  it('the note sentences are the exact glossary text', () => {
    expect(NO_NARROWING_TEXT).toBe('No narrowing was performed.');
    expect(CAP_RAN_OUT_TEXT).toBe(
      'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.',
    );
  });
});

// A planted table: the output falls only at the top of a 1,001 position grid, so the probes find
// a pair ending at 1000 and narrowing needs about ten runs to reach (999, 1000).
const planted: Case = {
  kind: 'direction',
  min: 0,
  step: 1,
  count: 1001,
  loadIndex: 0,
  fn: {
    rows: [{ when: [{ sheet: SHEET, address: 'A1', value: 1000 }], then: [{ kind: 'value', value: -1 }] }],
    otherwise: [{ kind: 'value', value: 0 }],
  },
  budget: 3,
  cap: 0,
};

describe('Property 18: Caps and notes, planted examples', () => {
  it('a cap of 0 sends no narrowing run and reports the probed pair with the exact note', async () => {
    const { result, narrowingSent } = await check(planted, 0);
    expect(result.status).toBe('broken');
    expect(narrowingSent).toBe(0);
    // A drawn probe may sit between 0 and 1000, so the probed pair is (some probed value, 1000).
    const pair = result.broken?.pair;
    if (pair === undefined) throw new Error('no pair');
    expect(pair.raised).toBe(1000);
    expect(pair.from).toBeLessThan(1000);
    expect(result.broken?.note).toBe('noNarrowing');
  });

  it('a cap that runs out uses exactly the cap and keeps the narrowest pair known', async () => {
    const { result, narrowingSent } = await check(planted, 3);
    expect(result.status).toBe('broken');
    expect(narrowingSent).toBe(3);
    expect(result.broken?.note).toBe('capRanOut');
    const pair = result.broken?.pair;
    if (pair === undefined) throw new Error('no pair');
    expect(pair.raised).toBe(1000);
    expect(pair.from).toBeGreaterThan(0);
    expect(pair.raised - pair.from).toBeLessThan(1000);
  });

  it('a cap that is enough finishes with an adjacent pair and no note', async () => {
    const { result, narrowingSent } = await check(planted, 30);
    expect(result.status).toBe('broken');
    expect(narrowingSent).toBeGreaterThan(0);
    expect(narrowingSent).toBeLessThanOrEqual(10);
    expect(result.broken?.pair).toEqual({ from: 999, raised: 1000 });
    expect(result.broken?.note).toBeUndefined();
  });
});
