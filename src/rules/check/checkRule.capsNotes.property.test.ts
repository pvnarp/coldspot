/**
 * Feature: rules-check, Property 18: Caps and notes
 * Validates: Requirements 10.5, 10.11, 11.6, 11.10, 11.11, 13.12
 *
 * Generator: a Direction, Bounds or Totals rule over one input cell, with a generated grid (min,
 * step, count, a load on the grid), a sheet function as plain data (so a failing table shrinks row
 * by row), a probe budget of 2 to 40 and a narrowing cap of 0 to 30 (small caps are favoured so
 * that the cap runs out often), or now and then a budget and cap of 0. The table answers small
 * whole numbers, and now and then an error or text. A Totals rule has one Row_Cell (PR #60 review
 * round 1, should fix 3). The Unchanged patterns (Resort and Offsetting_Pair) are drawn by a second
 * property below, on the workbooks of `arbRule`, with a port whose answer is a function of each
 * cell's effective value only, so the order of runs never changes an answer (PR #60 follow-up:
 * their caps and notes were checked nowhere, and Property 24 checks only the status). Its reference
 * is the same rule checked with a cap that no search reaches: the cap ran out exactly when that
 * search needs more than `cap` narrowing runs, and otherwise the capped result equals it.
 *
 * Oracle, written here and not taken from the code under test:
 * - a run counter: the narrowing runs sent are the requests logged beyond the log of the same rule
 *   checked with a cap of 0, whose requests must be a prefix (PR #60 review round 1, blocking 4).
 *   That cap-0 log must be the Baseline_Run and exactly the probes counted here from the grid, the
 *   budget and the table (PR #60 review round 2, blocking 2). `scenariosTried` is checked against
 *   these counts, never used to make them;
 * - for Direction, the pair, note and narrowing runs are found here: the first breaking pair of the
 *   logged probes in ascending order of value, bisected over the listed grid for the runs the cap
 *   allows (PR #60 review round 2, blocking 2);
 * - the exact note strings, written out in this file and compared with `NOT_NARROWED_TEXT` and
 *   with the note the Rules_Panel view shows;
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
 * Fixed examples show the three outcomes (cap 0, a cap that runs out, a cap that is enough) on a
 * planted table; they are the witnesses of those outcomes, so no drawn-outcome counter can fail a
 * correct implementation by seed (PR #60 review round 2, should fix 5).
 * PR #60 review round 1, blocking 4: for Direction, the cap that a narrowing needs is exactly
 * enough (same pair, no capRanOut) and one less runs out; fixed cap-boundary cases on grids 0 to 8
 * and 0 to 2 pin the logged runs, the pair, the note and the shown text. Should fix 3: a Bounds
 * baseline break with a budget and cap of 0 sends one run and carries noNarrowing.
 *
 * Limits: the answers come from a table in a fake port, not from the real engine. Only grids of 2
 * to 60 positions are generated, and the planted examples use 1,001 positions.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, ScalarValue, ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { arbRule } from '../../testing/arbRules';
import type { RuleCase } from '../../testing/arbRules';
import { FakeScenarioPort, evalSheetFunction } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import type { CheckDeps, PortResult, ScenarioPort } from './context';
import { NOT_NARROWED_TEXT } from '../types';
import type { NotNarrowedNote, Rule, RuleResult, RuleSpec } from '../types';
import { validateBinding } from '../binding/validate';
import { noNumberFormats } from '../number/source';
import { buildRuleView } from '../view/ruleView';
import { checkRule } from './checkRule';

const RUNS = 200;
const TOLERANCE = 0.000001;
const SHEET = 'Sheet1';

// The exact sentences of the glossary, written out here.
const NO_NARROWING_TEXT = 'No narrowing was performed.';
const CAP_RAN_OUT_TEXT =
  'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.';
const STUCK_PAIR_TEXT = 'The pair was not narrowed to neighbouring values.';
const TEXT_OF: Record<NotNarrowedNote, string> = {
  noNarrowing: NO_NARROWING_TEXT,
  capRanOut: CAP_RAN_OUT_TEXT,
  pairNotNarrowed: STUCK_PAIR_TEXT,
};

interface Case {
  readonly kind: 'direction' | 'bounds' | 'totals';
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
    kind: fc.constantFrom<'direction' | 'bounds' | 'totals'>('direction', 'bounds', 'totals'),
    min: fc.integer({ min: -20, max: 20 }),
    step: fc.constantFrom(1, 2, 0.5),
    count: fc.integer({ min: 2, max: 60 }),
    loadPick: fc.nat(),
    rows: fc.array(fc.record({ pick: fc.nat(), answer: arbAnswer, row: arbAnswer }), { maxLength: 14 }),
    otherwise: fc.integer({ min: -3, max: 3 }),
    // PR #60 review round 1, should fix 3: now and then a budget and cap of 0 (the glossary makes
    // the cap equal the budget, so a budget of 0 comes with a cap of 0).
    limits: fc.oneof(
      { weight: 8, arbitrary: fc.record({ budget: fc.integer({ min: 2, max: 40 }), cap: arbCap }) },
      { weight: 1, arbitrary: fc.constant({ budget: 0, cap: 0 }) },
    ),
  })
  .map((g): Case => {
    const loadIndex = g.loadPick % g.count;
    // The load value has no row, so the Baseline_Run and a re-run of the load value agree.
    const rows = g.rows
      .filter((r) => r.pick % g.count !== loadIndex)
      .map((r) => ({
        when: [{ sheet: SHEET, address: 'A1', value: g.min + (r.pick % g.count) * g.step }],
        // A Totals rule answers the Total_Cell and then its one Row_Cell.
        then: g.kind === 'totals' ? [r.answer, r.row] : [r.answer],
      }));
    const at = { kind: 'value', value: g.otherwise } as const;
    return {
      kind: g.kind,
      min: g.min,
      step: g.step,
      count: g.count,
      loadIndex,
      fn: { rows, otherwise: [at] },
      budget: g.limits.budget,
      cap: g.limits.cap,
    };
  });

function workbookOf(load: number): WorkbookModel {
  const cells: CellModel[] = [
    { address: 'A1', kind: 'constant', value: { type: 'number', value: load } },
    { address: 'B1', kind: 'formula', formula: 'A1*2' },
    { address: 'C1', kind: 'formula', formula: 'A1*3' },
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
  if (c.kind === 'totals') {
    return {
      kind: 'totals',
      total: watched,
      rows: [{ sheet: SHEET, range: 'C1' }],
      inputs: [{ target: { sheet: SHEET, range: 'A1' }, probe }],
    };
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
  /** The log of the same rule checked with a cap of 0: the Baseline_Run and the probes. */
  readonly probeRequests: readonly ScenarioRequest[];
  /**
   * Narrowing runs sent: the requests logged beyond the log of the same rule checked with a cap of
   * 0 (PR #60 review round 1, blocking 4). That log is checked against a probe count made here
   * (round 2, blocking 2), so a cap of 0 sends none.
   */
  readonly narrowingSent: number;
}

async function checkOnce(c: Case, narrowingCap: number): Promise<{ result: RuleResult; requests: readonly ScenarioRequest[] }> {
  const port = new FakeScenarioPort({ fn: c.fn });
  const rule: Rule = { id: 1, revision: 1, spec: specOf(c) };
  const result = await checkRule(depsFor(port, c, narrowingCap), rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
  return { result, requests: port.log };
}

async function check(c: Case, narrowingCap: number): Promise<Run> {
  const probes = await checkOnce(c, 0);
  // With a cap of 0 nothing is narrowed: the log is the Baseline_Run and the probes, counted here
  // and not from `scenariosTried` (PR #60 review round 2, blocking 2).
  expectProbeLog(c, probes.requests);
  expect(probes.result.scenariosTried).toBe(probes.requests.length);
  if (narrowingCap === 0) return { ...probes, probeRequests: probes.requests, narrowingSent: 0 };
  const run = await checkOnce(c, narrowingCap);
  expect(run.requests.slice(0, probes.requests.length)).toEqual(probes.requests);
  const narrowingSent = run.requests.length - probes.requests.length;
  // The count the result reports agrees with the log (it counts no narrowing run).
  expect(run.result.scenariosTried).toBe(probes.requests.length);
  return { ...run, probeRequests: probes.requests, narrowingSent };
}

/** The table's answers to one scenario: B1, and C1 too for a Totals rule. No value is the load. */
function answersAt(c: Case, value: number | undefined): CellResult[] {
  const outputs = [{ sheet: SHEET, address: 'B1' }, ...(c.kind === 'totals' ? [{ sheet: SHEET, address: 'C1' }] : [])];
  const inputs = value === undefined ? [] : [{ sheet: SHEET, address: 'A1', value }];
  return evalSheetFunction(c.fn, { inputs, outputs });
}

const numberOf = (r: CellResult | undefined): number | undefined =>
  r?.kind === 'value' && typeof r.value === 'number' ? r.value : undefined;

/**
 * Whether a scenario stops the probes, judged here (round 2, blocking 2): for Direction an output
 * that is not a number; for Bounds [-1, 1] a break; for Totals a Row_Cell or Total_Cell that is
 * not a number, or a total off its one row by more than the tolerance.
 */
function stopsProbes(c: Case, value: number | undefined): boolean {
  const [first, second] = answersAt(c, value);
  const out = numberOf(first);
  if (c.kind === 'direction') return out === undefined;
  if (c.kind === 'bounds') return out === undefined || -1 - out > TOLERANCE || out - 1 > TOLERANCE;
  const row = numberOf(second);
  return row === undefined || out === undefined || Math.abs(out - row) > TOLERANCE;
}

/**
 * The cap-0 log is the Baseline_Run and then distinct grid members other than the load: all of
 * them up to the budget, or up to and including the first that stops the probes. A break at the
 * load sends no probe (PR #60 review round 2, blocking 2).
 */
function expectProbeLog(c: Case, requests: readonly ScenarioRequest[]): void {
  expect(requests[0]?.inputs).toEqual([]);
  if (stopsProbes(c, undefined)) {
    expect(requests).toHaveLength(1);
    return;
  }
  const grid = gridOf(c);
  const load = gridValue(c, c.loadIndex);
  const values = loggedValues(c, requests.slice(1));
  for (const v of values) {
    expect(grid).toContain(v);
    expect(v).not.toBe(load);
  }
  expect(new Set(values).size).toBe(values.length);
  const stop = values.findIndex((v) => stopsProbes(c, v));
  expect(values.length).toBe(stop >= 0 ? stop + 1 : Math.min(c.budget, grid.length - 1));
}

type DirectionExpected =
  | { readonly kind: 'holds' }
  | { readonly kind: 'nonNumber' }
  | {
      readonly kind: 'pair';
      readonly from: number;
      readonly raised: number;
      readonly note: NotNarrowedNote | undefined;
      /** The A1 values of the narrowing runs, in order. */
      readonly mids: readonly number[];
    };

/**
 * For Direction (PR #60 review round 2, blocking 2): judges the probed values, finds the first
 * breaking pair in ascending order of value and bisects it over the listed grid, the lower half
 * first. A value already known costs nothing, a run past the cap stops with capRanOut, a middle that
 * is not a number or breaks neither half stops with pairNotNarrowed, and a cap of 0 keeps the
 * probed pair with noNarrowing.
 */
function directionExpected(c: Case, probed: readonly number[], cap: number): DirectionExpected {
  const known = new Map<number, number>();
  for (const value of probed) {
    const out = numberOf(answersAt(c, value)[0]);
    if (out === undefined) return { kind: 'nonNumber' };
    known.set(value, out);
  }
  const sorted = [...known.keys()].sort((x, y) => x - y);
  const outOf = (value: number): number => {
    const out = known.get(value);
    if (out === undefined) throw new Error('internal: an unknown value');
    return out;
  };
  let first = -1;
  for (let i = 1; i < sorted.length; i += 1) {
    if (outOf(sorted[i - 1] as number) - outOf(sorted[i] as number) > TOLERANCE) {
      first = i;
      break;
    }
  }
  if (first < 0) return { kind: 'holds' };
  const grid = gridOf(c);
  let lo = grid.indexOf(sorted[first - 1] as number);
  let hi = grid.indexOf(sorted[first] as number);
  let outLo = outOf(grid[lo] as number);
  let outHi = outOf(grid[hi] as number);
  const mids: number[] = [];
  const done = (note?: NotNarrowedNote): DirectionExpected => ({
    kind: 'pair',
    from: grid[lo] as number,
    raised: grid[hi] as number,
    note,
    mids,
  });
  if (cap === 0) return done('noNarrowing');
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    const value = grid[mid] as number;
    let out = known.get(value);
    if (out === undefined) {
      if (mids.length >= cap) return done('capRanOut');
      mids.push(value);
      const got = numberOf(answersAt(c, value)[0]);
      if (got === undefined) return done('pairNotNarrowed');
      out = got;
      known.set(value, got);
    }
    if (outLo - out > TOLERANCE) {
      hi = mid;
      outHi = out;
    } else if (out - outHi > TOLERANCE) {
      lo = mid;
      outLo = out;
    } else {
      return done('pairNotNarrowed');
    }
  }
  return done();
}

/** A Direction run against the oracle above: verdict, pair, note and narrowing runs. */
function expectDirection(c: Case, run: Run, cap: number): void {
  const want = directionExpected(c, loggedValues(c, run.probeRequests), cap);
  if (want.kind === 'holds') {
    expect(run.result.status).toBe('holds');
    expect(run.narrowingSent).toBe(0);
    return;
  }
  expect(run.result.status).toBe('broken');
  if (want.kind === 'nonNumber') {
    expect(run.result.broken?.pair).toBeUndefined();
    return;
  }
  expect(run.result.broken?.pair).toEqual({ from: want.from, raised: want.raised });
  expect(run.result.broken?.note).toBe(want.note);
  expect(loggedValues(c, run.requests.slice(run.probeRequests.length))).toEqual(want.mids);
}

/** The A1 value of each logged request, the load value for the Baseline_Run. */
function loggedValues(c: Case, requests: readonly ScenarioRequest[]): number[] {
  return requests.map((r) => {
    const a = r.inputs.find((i) => i.sheet === SHEET && i.address === 'A1');
    if (a === undefined) return gridValue(c, c.loadIndex);
    if (typeof a.value !== 'number') throw new Error('a logged A1 value is not a number');
    return a.value;
  });
}

/** The note text the Rules_Panel shows for a result (PR #60 review round 1, blocking 4). */
function shownNote(c: Case, result: RuleResult): string | null | undefined {
  const spec = specOf(c);
  const validated = validateBinding(spec, buildCellIndex(workbookOf(gridValue(c, c.loadIndex))));
  if (!validated.ok) throw new Error('the rule does not validate');
  const rule: Rule = { id: 1, revision: 1, spec };
  return buildRuleView(rule, result, validated.binding, [], noNumberFormats).broken?.narrowingNote;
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
    // PR #60 review round 2, should fix 5: the outcome counters that could fail by seed are gone;
    // the planted examples below are fixed witnesses of noNarrowing and of a clean finish.
    await fc.assert(
      fc.asyncProperty(arbCase, async (c) => {
        const run = await check(c, c.cap);
        const { result, requests, narrowingSent } = run;
        // PR #60 review round 2, blocking 2: Direction against the independent scan and bisection.
        if (c.kind === 'direction') expectDirection(c, run, c.cap);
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
        // PR #60 review round 1, should fix 3: a baseline break carries noNarrowing exactly when the
        // budget is 0, and the note shown is the exact sentence.
        if (baselineOnly) expect(note === 'noNarrowing').toBe(c.budget === 0);
        expect(shownNote(c, result)).toBe(note === undefined ? null : TEXT_OF[note]);

        if (note === 'noNarrowing') {
          expect(c.cap).toBe(0);
          expect(narrowingSent).toBe(0);
        } else if (c.cap === 0 && !baselineOnly) {
          // A break found by a probe with a cap of 0 must say that no narrowing was performed.
          throw new Error('a break found by a probe with a cap of 0 has no noNarrowing note');
        }

        if (note === 'capRanOut') {
          expect(narrowingSent).toBe(c.cap);
          expect(c.cap).toBeGreaterThan(0);
        }

        if (note === 'pairNotNarrowed') {
          expect(c.kind).toBe('direction');
          // The stuck pair can show up on the run that uses the last of the cap.
          expect(narrowingSent).toBeLessThanOrEqual(c.cap);
        }

        // Finished narrowing: no note, except the stuck-pair note.
        if (narrowingSent < c.cap) expect([undefined, 'pairNotNarrowed']).toContain(note);

        const pair = broken.pair;
        if (c.kind !== 'direction') expect(pair).toBeUndefined();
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
  });

  it('the note sentences are the exact glossary text', () => {
    expect(NO_NARROWING_TEXT).toBe('No narrowing was performed.');
    expect(CAP_RAN_OUT_TEXT).toBe(
      'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.',
    );
    // PR #60 review round 1, blocking 4: the strings the code shows, all three.
    expect(NOT_NARROWED_TEXT).toEqual(TEXT_OF);
  });

  it('for Direction, the cap a narrowing needs is exactly enough and one less runs out', async () => {
    // PR #60 review round 1, blocking 4. Round 2, should fix 5: the drawn-boundary counter is gone;
    // the fixed cases below on grid 0 to 8 (cap 3 enough, cap 2 runs out) are its witness.
    await fc.assert(
      fc.asyncProperty(arbCase, async (c0) => {
        const c: Case = { ...c0, kind: 'direction', budget: Math.max(c0.budget, 2) };
        const full = await check(c, 1000);
        const pair = full.result.broken?.pair;
        if (pair === undefined || full.result.broken?.note === 'noNarrowing') return;
        const needed = full.narrowingSent;
        if (needed === 0) return;
        const enough = await check(c, needed);
        expect(enough.narrowingSent).toBe(needed);
        expect(enough.result).toEqual(full.result);
        expect(enough.result.broken?.note).not.toBe('capRanOut');
        const short = await check(c, needed - 1);
        expect(short.narrowingSent).toBe(needed - 1);
        // PR #60 review round 2, blocking 2: the short pair is the independent bisection's.
        expectDirection(c, full, 1000);
        expectDirection(c, short, needed - 1);
        expect(loggedValues(c, short.requests)).toEqual(loggedValues(c, full.requests).slice(0, -1));
        if (needed - 1 === 0) {
          expect(short.result.broken?.note).toBe('noNarrowing');
        } else {
          expect(short.result.broken?.note).toBe('capRanOut');
          expect(shownNote(c, short.result)).toBe(CAP_RAN_OUT_TEXT);
        }
      }),
      { numRuns: RUNS },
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

// PR #60 review round 1, blocking 4: a grid of 0 to N by 1, load 0, a budget of 1 (so the only
// probe is the required max), and a drop only at N.
function dropAtTop(top: number): Case {
  return {
    kind: 'direction',
    min: 0,
    step: 1,
    count: top + 1,
    loadIndex: 0,
    fn: {
      rows: [{ when: [{ sheet: SHEET, address: 'A1', value: top }], then: [{ kind: 'value', value: -1 }] }],
      otherwise: [{ kind: 'value', value: 0 }],
    },
    budget: 1,
    cap: 0,
  };
}

describe('Property 18: Caps and notes, the cap boundary', () => {
  it('(0, 8) with cap 2 runs 4 and 6 and stops at (6, 8) with capRanOut', async () => {
    const c = dropAtTop(8);
    const { result, requests, narrowingSent } = await check(c, 2);
    expect(loggedValues(c, requests)).toEqual([0, 8, 4, 6]);
    expect(narrowingSent).toBe(2);
    expect(result.status).toBe('broken');
    expect(result.broken?.pair).toEqual({ from: 6, raised: 8 });
    expect(result.broken?.note).toBe('capRanOut');
    expect(shownNote(c, result)).toBe(CAP_RAN_OUT_TEXT);
  });

  it('(0, 8) with cap 3 is exactly enough: runs 4, 6 and 7 and finishes at (7, 8) with no note', async () => {
    // PR #60 review round 2, should fix 5: a fixed witness of a cap that is exactly enough.
    const c = dropAtTop(8);
    const { result, requests, narrowingSent } = await check(c, 3);
    expect(loggedValues(c, requests)).toEqual([0, 8, 4, 6, 7]);
    expect(narrowingSent).toBe(3);
    expect(result.broken?.pair).toEqual({ from: 7, raised: 8 });
    expect(result.broken?.note).toBeUndefined();
  });

  it('(8, 16) with cap 2 runs 12 and 14 and reports (14, 16) with capRanOut', async () => {
    // PR #60 review round 2, blocking 2: grid 0 to 16, load 8, budget 2, a drop only at 16. The
    // probes are 0 and 16, so the probed pair is (8, 16); reporting it unchanged must fail.
    const c: Case = {
      kind: 'direction',
      min: 0,
      step: 1,
      count: 17,
      loadIndex: 8,
      fn: {
        rows: [{ when: [{ sheet: SHEET, address: 'A1', value: 16 }], then: [{ kind: 'value', value: -1 }] }],
        otherwise: [{ kind: 'value', value: 0 }],
      },
      budget: 2,
      cap: 0,
    };
    const run = await check(c, 2);
    const values = loggedValues(c, run.requests);
    expect(values[0]).toBe(8);
    expect([...values.slice(1, 3)].sort((x, y) => x - y)).toEqual([0, 16]);
    expect(values.slice(3)).toEqual([12, 14]);
    expect(run.result.broken?.pair).toEqual({ from: 14, raised: 16 });
    expect(run.result.broken?.note).toBe('capRanOut');
    expect(shownNote(c, run.result)).toBe(CAP_RAN_OUT_TEXT);
    expectDirection(c, run, 2);
  });

  it('(0, 2) with cap 1 runs 1 and finishes at (1, 2) with no note', async () => {
    const c = dropAtTop(2);
    const { result, requests, narrowingSent } = await check(c, 1);
    expect(loggedValues(c, requests)).toEqual([0, 2, 1]);
    expect(narrowingSent).toBe(1);
    expect(result.status).toBe('broken');
    expect(result.broken?.pair).toEqual({ from: 1, raised: 2 });
    expect(result.broken?.note).toBeUndefined();
    expect(shownNote(c, result)).toBeNull();
  });

  it('a Bounds baseline break with a budget and cap of 0 sends one run and says no narrowing', async () => {
    // PR #60 review round 1, should fix 3: Bounds [-1, 1], baseline output 2.
    const c: Case = {
      kind: 'bounds',
      min: 0,
      step: 1,
      count: 9,
      loadIndex: 3,
      fn: { rows: [], otherwise: [{ kind: 'value', value: 2 }] },
      budget: 0,
      cap: 0,
    };
    const { result, requests } = await check(c, 0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.inputs).toEqual([]);
    expect(result.status).toBe('broken');
    expect(result.broken?.inputs).toEqual([{ cell: { sheet: SHEET, address: 'A1' }, value: 3 }]);
    expect(result.broken?.note).toBe('noNarrowing');
    expect(shownNote(c, result)).toBe(NO_NARROWING_TEXT);
  });
});

// ---- Unchanged patterns (PR #60 follow-up) ----

interface UnchangedCase {
  readonly rule: RuleCase;
  readonly budget: number;
  readonly cap: number;
  /** Picks the answers; 0 answers the same number everywhere, so the rule holds. */
  readonly salt: number;
}

const arbUnchangedCase: fc.Arbitrary<UnchangedCase> = fc.record({
  rule: arbRule.filter((r) => r.spec.kind === 'unchanged'),
  budget: fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 5, arbitrary: fc.integer({ min: 1, max: 30 }) }),
  // Small caps are favoured, so that the cap runs out often.
  cap: fc.oneof({ weight: 3, arbitrary: fc.integer({ min: 0, max: 3 }) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 30 }) }),
  salt: fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 4, arbitrary: fc.integer({ min: 1, max: 1000 }) }),
});

/**
 * Answers every output from the effective value of each constant cell of the workbook (the
 * assignment when the request has one, otherwise the load value), so one scenario always gets one
 * answer, whatever the order of runs.
 */
class EffectivePort implements ScenarioPort {
  readonly log: ScenarioRequest[] = [];
  private readonly loads: ReadonlyArray<readonly [string, ScalarValue]>;
  private readonly salt: number;

  constructor(rule: RuleCase, salt: number) {
    const loads: Array<readonly [string, ScalarValue]> = [];
    for (const sheet of rule.model.sheets) {
      for (const c of sheet.cells) {
        if (c.kind !== 'constant') continue;
        const v = c.value;
        loads.push([`${sheet.name.toLowerCase()}!${c.address}`, v.type === 'number' || v.type === 'text' || v.type === 'boolean' ? v.value : null]);
      }
    }
    this.loads = loads;
    this.salt = salt;
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    const copy = structuredClone(request);
    this.log.push(copy);
    const assigned = new Map<string, ScalarValue>(copy.inputs.map((i) => [`${i.sheet.toLowerCase()}!${i.address}`, i.value]));
    const state = JSON.stringify(this.loads.map(([key, load]) => (assigned.has(key) ? assigned.get(key) : load)));
    let h = this.salt;
    for (const ch of state) h = (h * 31 + ch.charCodeAt(0)) % 1_000_003;
    const results = copy.outputs.map((_o, k): CellResult => ({ kind: 'value', value: this.salt === 0 ? 0 : (h + k) % 3 }));
    return Promise.resolve({ kind: 'outcome', outcome: { results, runDurationMs: 0 } });
  }
}

/** True when an Offsetting request assigns 0 to the Refund_Cell and the Rebooking_Cell. */
function isReference(spec: RuleSpec, request: ScenarioRequest): boolean {
  if (spec.kind !== 'unchanged' || spec.pattern !== 'offsettingPair') return false;
  const valueAt = (c: { sheet: string; address: string }): unknown =>
    request.inputs.find((i) => i.sheet.toLowerCase() === c.sheet.toLowerCase() && i.address === c.address)?.value;
  return valueAt(spec.refund) === 0 && valueAt(spec.rebooking) === 0;
}

/** Narrowing runs of the longest prefix of whole steps that fits in `cap`. */
function stepsThatFit(spec: RuleSpec, narrowing: readonly ScenarioRequest[], cap: number): number {
  let sent = 0;
  let i = 0;
  while (i < narrowing.length) {
    const request = narrowing[i];
    const size = request !== undefined && isReference(spec, request) ? 2 : 1;
    if (sent + size > cap) break;
    sent += size;
    i += size;
  }
  return sent;
}

async function checkUnchangedOnce(u: UnchangedCase, cap: number): Promise<{ result: RuleResult; requests: readonly ScenarioRequest[] }> {
  const port = new EffectivePort(u.rule, u.salt);
  const deps: CheckDeps = {
    port,
    index: u.rule.index,
    config: { probeBudget: u.budget, narrowingCap: cap },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
  const result = await checkRule(deps, { id: 1, revision: 1, spec: u.rule.spec });
  if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
  return { result, requests: port.log };
}

describe('Property 18: Caps and notes, the Unchanged patterns', () => {
  it('narrowing sends at most cap runs, and each note matches what happened', async () => {
    await fc.assert(
      fc.asyncProperty(arbUnchangedCase, async (u) => {
        const validated = validateBinding(u.rule.spec, u.rule.index);
        if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
        // The run counter: requests beyond the log of the same rule checked with a cap of 0.
        const probes = await checkUnchangedOnce(u, 0);
        expect(probes.result.scenariosTried).toBe(probes.requests.length);
        const run = u.cap === 0 ? probes : await checkUnchangedOnce(u, u.cap);
        expect(run.requests.slice(0, probes.requests.length)).toEqual(probes.requests);
        const narrowingSent = run.requests.length - probes.requests.length;
        expect(run.result.scenariosTried).toBe(probes.requests.length);
        expect(narrowingSent).toBeGreaterThanOrEqual(0);
        expect(narrowingSent).toBeLessThanOrEqual(u.cap);

        const { result } = run;
        if (result.status !== 'broken') {
          expect(result.broken).toBeUndefined();
          expect(narrowingSent).toBe(0);
          return;
        }
        const broken = result.broken;
        if (broken === undefined) throw new Error('a Broken result has no broken detail');
        const note = broken.note;
        expect(broken.pair).toBeUndefined();
        // The Baseline_Run is the reference, so a break needs a probe: a cap of 0 says so.
        expect(probes.requests.length).toBeGreaterThan(1);
        if (u.cap === 0) expect(note).toBe('noNarrowing');
        if (note === 'noNarrowing') expect(u.cap).toBe(0);
        if (note === 'capRanOut') expect(u.cap).toBeGreaterThan(0);
        // The stuck-pair note is for Direction only.
        expect(note).not.toBe('pairNotNarrowed');
        if (u.cap > 0) {
          // The same rule with a cap no search reaches: every answer is a function of the
          // scenario, so the capped log is a prefix of this one. The cap ran out exactly when the
          // whole search needs more than `cap` narrowing runs; otherwise the two runs are the same.
          const full = await checkUnchangedOnce(u, 1_000_000);
          const fullNarrowing = full.requests.slice(probes.requests.length);
          const fullSent = fullNarrowing.length;
          expect(full.requests.slice(0, run.requests.length)).toEqual(run.requests);
          if (fullSent > u.cap) {
            expect(note).toBe('capRanOut');
            // The capped search sends the longest run of whole steps that fits (PR #78 review,
            // blocking 1). An Offsetting Reference is sent immediately before the changed run at
            // its X (Requirement 7, criterion 9), so the two are one step of two runs, and a
            // Reference never ends the capped log; every other narrowing run is a step of one.
            expect(narrowingSent).toBe(stepsThatFit(u.rule.spec, fullNarrowing, u.cap));
          } else {
            expect(note).toBeUndefined();
            expect(narrowingSent).toBe(fullSent);
            expect(result).toStrictEqual(full.result);
          }
        }
        const rule: Rule = { id: 1, revision: 1, spec: u.rule.spec };
        const shown = buildRuleView(rule, result, validated.binding, [], noNumberFormats).broken?.narrowingNote;
        expect(shown).toBe(note === undefined ? null : TEXT_OF[note]);
      }),
      { numRuns: RUNS },
    );
  });
});

// ---- Fixed Unchanged cap boundaries, worked by hand (PR #78 review, blocking 2) ----

const fixedNum = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });

function fixedIndex(cells: CellModel[]): ReturnType<typeof buildCellIndex> {
  return buildCellIndex({
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [{ name: SHEET, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  });
}

async function runFixed(
  cells: CellModel[],
  spec: RuleSpec,
  fn: SheetFunction,
  budget: number,
  cap: number,
): Promise<{ result: RuleResult; log: readonly ScenarioRequest[]; shown: string | null | undefined }> {
  const index = fixedIndex(cells);
  const port = new FakeScenarioPort({ fn });
  const deps: CheckDeps = {
    port,
    index,
    config: { probeBudget: budget, narrowingCap: cap },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
  const rule: Rule = { id: 1, revision: 1, spec };
  const result = await checkRule(deps, rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
  const validated = validateBinding(spec, index);
  if (!validated.ok) throw new Error('the fixed rule does not validate');
  const shown = buildRuleView(rule, result, validated.binding, [], noNumberFormats).broken?.narrowingNote;
  return { result, log: port.log, shown };
}

const at1 = (address: string, value: number): { sheet: string; address: string; value: number } => ({ sheet: SHEET, address, value });
const valuesOf = (r: ScenarioRequest): string => (r.inputs.length === 0 ? 'none' : r.inputs.map((a) => `${a.address}=${String(a.value)}`).join(','));

describe('Property 18: Caps and notes, fixed Unchanged cap boundaries', () => {
  // A5:A8 hold 1, 2, 3, 4 and the watched cell answers 999 exactly when A5 is 4, else 100. The
  // reversed arrangement is the first Probe and breaks. The smallest breaking arrangement moves the
  // fewest cells: A5 must hold 4, so the least is a swap of A5 and A8, 4, 2, 3, 1 (two cells).
  const resortCells = [fixedNum('A5', 1), fixedNum('A6', 2), fixedNum('A7', 3), fixedNum('A8', 4), { address: 'B1', kind: 'formula', formula: 'SUM(A5:A8)' } as CellModel];
  const resort: RuleSpec = { kind: 'unchanged', pattern: 'resort', watched: { sheet: SHEET, address: 'B1' }, sortBlock: { sheet: SHEET, range: 'A5:A8' } };
  const resortFn: SheetFunction = { rows: [{ when: [at1('A5', 4)], then: [{ kind: 'value', value: 999 }] }], otherwise: [{ kind: 'value', value: 100 }] };
  const loads: Record<string, number> = { A5: 1, A6: 2, A7: 3, A8: 4 };
  /** The arrangement a request gives, in block order. */
  const arrangement = (r: ScenarioRequest): number[] =>
    ['A5', 'A6', 'A7', 'A8'].map((a) => {
      const v = r.inputs.find((i) => i.address === a)?.value;
      return typeof v === 'number' ? v : (loads[a] ?? 0);
    });
  const moved = (arr: readonly number[]): number => arr.filter((v, i) => v !== [1, 2, 3, 4][i]).length;

  it('Resort: a cap of 0 keeps the reversed arrangement and says no narrowing was performed', async () => {
    const { result, log, shown } = await runFixed(resortCells, resort, resortFn, 2000, 0);
    expect(log.map(valuesOf)).toEqual(['none', 'A5=4,A6=3,A7=2,A8=1']);
    expect(result.broken?.note).toBe('noNarrowing');
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([4, 3, 2, 1]);
    expect(shown).toBe(NO_NARROWING_TEXT);
  });

  it('Resort: a cap of 1 runs out and reports the smallest breaking arrangement it tried', async () => {
    const { result, log, shown } = await runFixed(resortCells, resort, resortFn, 2000, 1);
    expect(log).toHaveLength(3);
    // Judged here from the table: a tried arrangement breaks when A5 is 4; of those, fewest moved.
    const breaking = log.slice(1).map(arrangement).filter((arr) => arr[0] === 4);
    const smallest = [...breaking].sort((x, y) => moved(x) - moved(y))[0];
    expect(result.broken?.note).toBe('capRanOut');
    expect(result.broken?.inputs.map((i) => i.value)).toEqual(smallest);
    expect(shown).toBe(CAP_RAN_OUT_TEXT);
  });

  it('Resort: an unlimited cap reaches the swap of A5 and A8 with no note, in at most 2 narrowing runs', async () => {
    const { result, log, shown } = await runFixed(resortCells, resort, resortFn, 2000, 1_000_000);
    expect(result.broken?.note).toBeUndefined();
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([4, 2, 3, 1]);
    expect(log.length - 2).toBeLessThanOrEqual(2);
    expect(shown).toBeNull();
  });

  // One X (5) and refund amounts 1, 2 and 3. The watched cell answers 999 when the Refund_Cell is
  // -2 or -3, else 100, so R of 1 holds and R of 2 and 3 break. A budget of 3 sends the Reference
  // (5, 0, 0) and the required R values 1 and 3 (Requirement 7, criterion 9); R of 3 breaks. The
  // only smaller untried pair is R of 2, at an X whose Reference is known, so the whole search is
  // one run, and R of 2 is the smallest breaking pair (Requirement 11, criterion 5).
  const offsetCells = [fixedNum('A1', 5), fixedNum('B1', 0), fixedNum('C1', 0), { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' } as CellModel];
  const offsetting: RuleSpec = {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: { sheet: SHEET, address: 'D1' },
    base: { cell: { sheet: SHEET, address: 'A1' }, probe: { min: 5, max: 5, resolution: 1 } },
    refund: { sheet: SHEET, address: 'B1' },
    rebooking: { sheet: SHEET, address: 'C1' },
    refundAmount: { min: 1, max: 3, resolution: 1 },
  };
  const offsetFn: SheetFunction = {
    rows: [
      { when: [at1('B1', -2)], then: [{ kind: 'value', value: 999 }] },
      { when: [at1('B1', -3)], then: [{ kind: 'value', value: 999 }] },
    ],
    otherwise: [{ kind: 'value', value: 100 }],
  };
  const probeLog = ['none', 'A1=5,B1=0,C1=0', 'A1=5,B1=-1,C1=1', 'A1=5,B1=-3,C1=3'];

  it('Offsetting: a cap of 0 keeps R of 3 and says no narrowing was performed', async () => {
    const { result, log, shown } = await runFixed(offsetCells, offsetting, offsetFn, 3, 0);
    expect(log.map(valuesOf)).toEqual(probeLog);
    expect(result.broken?.note).toBe('noNarrowing');
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([5, -3, 3]);
    expect(shown).toBe(NO_NARROWING_TEXT);
  });

  it('Offsetting: a cap of 1 is enough: one run, R of 2, and no note', async () => {
    const { result, log, shown } = await runFixed(offsetCells, offsetting, offsetFn, 3, 1);
    expect(log.map(valuesOf)).toEqual([...probeLog, 'A1=5,B1=-2,C1=2']);
    expect(result.broken?.note).toBeUndefined();
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([5, -2, 2]);
    expect(shown).toBeNull();
  });

  // The two-run step (a Reference, then the changed run at its X) running out is pinned by hand in
  // `check.pr60.test.ts`; here an unlimited cap sends the same one run as a cap of 1.
  it('Offsetting: an unlimited cap sends the same one run and reports R of 2 with no note', async () => {
    const { result, log, shown } = await runFixed(offsetCells, offsetting, offsetFn, 3, 1_000_000);
    expect(log.map(valuesOf)).toEqual([...probeLog, 'A1=5,B1=-2,C1=2']);
    expect(result.broken?.note).toBeUndefined();
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([5, -2, 2]);
    expect(shown).toBeNull();
  });
});
