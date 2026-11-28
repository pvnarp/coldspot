/**
 * Feature: rules-check, Property 16: A Direction result is an adjacent grid pair that breaks again
 * Validates: Requirements 10.1, 10.4, 10.7, 10.8, 10.10, 19.3
 *
 * Generator: a Direction rule over one input cell with a generated grid (min, step, count, a load
 * on the grid, a step of 1, 2 or 0.5) and a sheet function as plain data, so a failing table
 * shrinks row by row. The table gives small whole numbers, and now and then an error or text.
 *
 * Oracle, written here and not taken from the code under test:
 * - the grid is listed in the test from min, step and count (exact binary steps) plus zero when in
 *   range, so adjacency is a difference of one position in that sorted list;
 * - the pair is re-run through a new fake port: the output at `raised` must be below the output at
 *   `from` by more than 0.000001;
 * - the pair comes from narrowing the lowest-higher-value breaking pair: the same rule is checked
 *   again with a narrowing cap of 0, which reports the probed pair itself (note `noNarrowing`),
 *   and the narrowed pair must lie inside it.
 *
 * Checks: the rule is Broken; `from` and `raised` are grid members; they are adjacent unless a
 * note applies (`capRanOut` or `pairNotNarrowed`); the pair breaks again on a re-run; and it lies
 * inside the probed pair. A break on an error or text output has no pair and is skipped here
 * (Requirement 10.7 is covered by the unit tests of task 16.4).
 *
 * An independent oracle (PR #60 review round 1, blocking 2): the probed values are read from the
 * port's log of the same rule checked with a cap of 0, their outputs are evaluated from the table,
 * the first breaking pair in ascending order of value (Requirement 10.1) is found here, and the
 * bisection of Requirement 10.2 to 10.5 is run here over the listed grid with the cap. The verdict,
 * the pair, the note, the expected and actual values and the narrowing requests must all equal the
 * oracle's, so a Holds result where the oracle finds a break fails. A second generator branch
 * draws small grids with a budget above the grid size, so every member is probed, and a drop at
 * the lower range end. Fixed witnesses (holds, no pair, capRanOut, every member probed with the
 * pair at the lower end) replace counters that a seed could leave at 0 (PR #60 review round 2,
 * should fix 5).
 *
 * Limits: the answers come from a table in a fake port, not from the real engine. Only grids of
 * 2 to 60 positions are generated. The probed values come from the run with a cap of 0, so the
 * oracle trusts that run to send no narrowing request (Property 18 checks that).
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

interface Case {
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

const arbCase: fc.Arbitrary<Case> = fc
  .record({
    min: fc.integer({ min: -20, max: 20 }),
    step: fc.constantFrom(1, 2, 0.5),
    count: fc.integer({ min: 2, max: 60 }),
    loadPick: fc.nat(),
    rows: fc.array(fc.record({ pick: fc.nat(), answer: arbAnswer }), { maxLength: 14 }),
    otherwise: fc.integer({ min: -3, max: 3 }),
    budget: fc.integer({ min: 2, max: 40 }),
    // Small caps are favoured so that the cap runs out (PR #60 review round 1, blocking 2).
    cap: fc.oneof(
      { weight: 1, arbitrary: fc.integer({ min: 0, max: 3 }) },
      { weight: 2, arbitrary: fc.integer({ min: 0, max: 40 }) },
    ),
  })
  .map((g): Case => {
    const loadIndex = g.loadPick % g.count;
    const partial = { min: g.min, step: g.step, count: g.count, loadIndex };
    // The load value has no row, so the Baseline_Run (no assignment) and a re-run of the load value
    // get the same answer, as a real sheet would give.
    const rows = g.rows
      .filter((r) => r.pick % g.count !== loadIndex)
      .map((r) => ({
        when: [
          {
            sheet: SHEET,
            address: 'A1',
            value: g.min + (r.pick % g.count) * g.step,
          },
        ],
        then: [r.answer],
      }));
    return {
      ...partial,
      fn: { rows, otherwise: [{ kind: 'value', value: g.otherwise }] },
      budget: g.budget,
      cap: g.cap,
    };
  });

// PR #60 review round 1, blocking 2: small grids with a budget above the grid size, so every
// member is probed, and a drop at the lower range end (the output at min is above the output at the
// next member). The other members answer drawn whole numbers, so later drops are drawn too.
const arbLowEnd: fc.Arbitrary<Case> = fc
  .record({
    min: fc.integer({ min: -20, max: 20 }),
    step: fc.constantFrom(1, 2, 0.5),
    count: fc.integer({ min: 2, max: 12 }),
    others: fc.array(fc.integer({ min: -3, max: 3 }), { minLength: 12, maxLength: 12 }),
    otherwise: fc.integer({ min: -3, max: 3 }),
    drop: fc.integer({ min: 1, max: 3 }),
    cap: fc.integer({ min: 0, max: 40 }),
  })
  .map((g): Case => {
    // The load is the top member, so it has no row; the next member up from min answers `otherwise`
    // when it is the load or zero off the series, and a drawn number otherwise.
    const loadIndex = g.count - 1;
    const second = g.count === 2 ? g.otherwise : (g.others[1] ?? 0);
    const rows = Array.from({ length: loadIndex }, (_unused, i) => ({
      when: [{ sheet: SHEET, address: 'A1', value: g.min + i * g.step }],
      then: [
        {
          kind: 'value',
          value: i === 0 ? Math.max(second, g.otherwise) + g.drop : (g.others[i] ?? 0),
        } as CellResult,
      ],
    }));
    return {
      min: g.min,
      step: g.step,
      count: g.count,
      loadIndex,
      fn: { rows, otherwise: [{ kind: 'value', value: g.otherwise }] },
      budget: 40,
      cap: g.cap,
    };
  });

const arbAny: fc.Arbitrary<Case> = fc.oneof(
  { weight: 3, arbitrary: arbCase },
  { weight: 1, arbitrary: arbLowEnd },
);

const cellModel = (address: string, load: number): CellModel =>
  address === 'A1'
    ? { address, kind: 'constant', value: { type: 'number', value: load } }
    : { address, kind: 'formula', formula: 'A1*2' };

function workbookOf(load: number): WorkbookModel {
  return {
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [{ name: SHEET, visibility: 'visible', cells: [cellModel('A1', load), cellModel('B1', load)] }],
    names: [],
    externalLinks: [],
  };
}

function specOf(c: Case): RuleSpec {
  return {
    kind: 'direction',
    input: {
      cell: { sheet: SHEET, address: 'A1' },
      probe: { min: c.min, max: gridValue(c, c.count - 1), resolution: c.step },
    },
    watched: { sheet: SHEET, address: 'B1' },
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

async function checkLogged(
  c: Case,
  narrowingCap: number,
): Promise<{ result: RuleResult; requests: readonly ScenarioRequest[] }> {
  const rule: Rule = { id: 1, revision: 1, spec: specOf(c) };
  const port = new FakeScenarioPort({ fn: c.fn });
  const result = await checkRule(depsFor(port, c, narrowingCap), rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
  return { result, requests: port.log };
}

async function check(c: Case, narrowingCap: number): Promise<RuleResult> {
  return (await checkLogged(c, narrowingCap)).result;
}

// ---- The independent oracle (PR #60 review round 1, blocking 2) ----

/** The grid listed from min, step and count, plus zero when in range, sorted. */
function gridOf(c: Case): number[] {
  const series = Array.from({ length: c.count }, (_unused, i) => gridValue(c, i));
  const max = gridValue(c, c.count - 1);
  const extra = c.min <= 0 && 0 <= max ? [0] : [];
  return [...new Set([...series, ...extra])].sort((x, y) => x - y);
}

/** The A1 value a logged request sets, or the load value when it sets none (the Baseline_Run). */
function valueOf(c: Case, request: ScenarioRequest): number {
  const a = request.inputs.find((i) => i.sheet === SHEET && i.address === 'A1');
  if (a === undefined) return gridValue(c, c.loadIndex);
  if (typeof a.value !== 'number') throw new Error('a logged A1 value is not a number');
  return a.value;
}

/** The table's number at one A1 value, or undefined when it answers an error or text. */
function tableNumber(c: Case, value: number): number | undefined {
  const request: ScenarioRequest = {
    inputs: [{ sheet: SHEET, address: 'A1', value }],
    outputs: [{ sheet: SHEET, address: 'B1' }],
  };
  const answer = evalSheetFunction(c.fn, request)[0];
  return answer?.kind === 'value' && typeof answer.value === 'number' ? answer.value : undefined;
}

type Expected =
  | { readonly kind: 'holds' }
  | { readonly kind: 'nonNumber' }
  | {
      readonly kind: 'pair';
      readonly probedFrom: number;
      readonly from: number;
      readonly raised: number;
      readonly outFrom: number;
      readonly outRaised: number;
      readonly note: 'noNarrowing' | 'capRanOut' | 'pairNotNarrowed' | undefined;
      /** The A1 values of the narrowing runs, in order. */
      readonly mids: readonly number[];
    };

/**
 * Judges the probes in the order they were sent, finds the first breaking pair in ascending order
 * of value and bisects it over the listed grid: the lower half first, a value already known costs
 * nothing, a run past the cap stops with capRanOut, a non-number middle or neither half breaking
 * stops with pairNotNarrowed, and a cap of 0 keeps the probed pair with noNarrowing.
 */
function expectedOf(c: Case, probed: readonly number[], cap: number): Expected {
  const known = new Map<number, number>();
  for (const value of probed) {
    const out = tableNumber(c, value);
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
  const probedFrom = sorted[first - 1] as number;
  let lo = grid.indexOf(probedFrom);
  let hi = grid.indexOf(sorted[first] as number);
  let outLo = outOf(grid[lo] as number);
  let outHi = outOf(grid[hi] as number);
  const mids: number[] = [];
  const done = (note?: 'noNarrowing' | 'capRanOut' | 'pairNotNarrowed'): Expected => ({
    kind: 'pair',
    probedFrom,
    from: grid[lo] as number,
    raised: grid[hi] as number,
    outFrom: outLo,
    outRaised: outHi,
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
      const got = tableNumber(c, value);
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

/** Re-runs one value of the input cell through a fresh fake port and returns the B1 answer. */
async function rerun(c: Case, value: number): Promise<CellResult | undefined> {
  const port = new FakeScenarioPort({ fn: c.fn });
  const request: ScenarioRequest = {
    inputs: [{ sheet: SHEET, address: 'A1', value }],
    outputs: [{ sheet: SHEET, address: 'B1' }],
  };
  const answer = await port.run(request);
  if (answer.kind !== 'outcome') throw new Error('the fake port did not answer');
  // The port answers what the case's table says, read here row by row and not through
  // `evalSheetFunction`, which the port itself uses (PR #60 follow-up: this compared it with itself).
  expect(answer.outcome.results).toStrictEqual([tableRowAt(c, value)]);
  return answer.outcome.results[0];
}

/** The case's table at one A1 value: the first row whose one condition is that value, or `otherwise`. */
function tableRowAt(c: Case, value: number): CellResult | undefined {
  for (const row of c.fn.rows) {
    if (row.when.length !== 1) throw new Error('a case row has more than one condition');
    const [w] = row.when;
    if (w?.sheet === SHEET && w.address === 'A1' && w.value === value) return row.then[0];
  }
  return c.fn.otherwise[0];
}

/**
 * Checks one case against the oracle: the probes do not depend on the cap, and the verdict, pair,
 * note, expected and actual values and narrowing runs are the oracle's. Returns the oracle's answer.
 */
async function againstOracle(c: Case): Promise<Expected> {
  const probeLog = (await checkLogged(c, 0)).requests;
  const { result, requests } = await checkLogged(c, c.cap);
  // The probes do not depend on the cap.
  expect(requests.slice(0, probeLog.length)).toEqual(probeLog);
  const probed = probeLog.map((r) => valueOf(c, r));
  const want = expectedOf(c, probed, c.cap);
  if (want.kind === 'holds') {
    expect(result.status).toBe('holds');
    expect(requests.length).toBe(probeLog.length);
    return want;
  }
  expect(result.status).toBe('broken');
  const broken = result.broken;
  if (broken === undefined) throw new Error('a Broken result has no broken detail');
  if (want.kind === 'nonNumber') {
    // An error or text output breaks its own scenario: no pair (Requirement 10.7).
    expect(broken.pair).toBeUndefined();
    expect(broken.expected).toEqual({ kind: 'aNumber' });
    expect(broken.actual.kind).not.toBe('number');
    return want;
  }
  expect(broken.pair).toEqual({ from: want.from, raised: want.raised });
  expect(broken.note).toBe(want.note);
  expect(broken.inputs).toEqual([{ cell: { sheet: SHEET, address: 'A1' }, value: want.raised }]);
  expect(broken.expected).toEqual({ kind: 'notBelow', value: want.outFrom });
  expect(broken.actual).toEqual({ kind: 'number', value: want.outRaised });
  expect(requests.slice(probeLog.length).map((r) => valueOf(c, r))).toEqual(want.mids);
  return want;
}

describe('Property 16: A Direction result is an adjacent grid pair that breaks again', () => {
  it('a reported pair is a pair of grid members, adjacent unless a note applies, and it breaks on a re-run', async () => {
    let pairsChecked = 0;
    await fc.assert(
      fc.asyncProperty(arbAny, async (c) => {
        const result = await check(c, c.cap);
        if (result.status !== 'broken') return;
        const broken = result.broken;
        if (broken === undefined) throw new Error('a Broken result has no broken detail');
        const pair = broken.pair;
        if (pair === undefined) return; // an error or text output: no pair (Requirement 10.7)
        pairsChecked += 1;

        // The Resolution_Grid is the series plus max, the load value and zero when in range
        // (Requirement 7.6). Zero is not on every series, so the oracle adds it.
        const series = Array.from({ length: c.count }, (_unused, i) => gridValue(c, i));
        const max = gridValue(c, c.count - 1);
        const extra = c.min <= 0 && 0 <= max ? [0] : [];
        const grid = [...new Set([...series, ...extra])].sort((x, y) => x - y);
        const fromIndex = grid.indexOf(pair.from);
        const raisedIndex = grid.indexOf(pair.raised);
        expect(fromIndex).toBeGreaterThanOrEqual(0);
        expect(raisedIndex).toBeGreaterThan(fromIndex);
        if (broken.note === undefined) expect(raisedIndex - fromIndex).toBe(1);

        const atFrom = await rerun(c, pair.from);
        const atRaised = await rerun(c, pair.raised);
        const fromOutput = atFrom;
        if (fromOutput?.kind !== 'value' || typeof fromOutput.value !== 'number') {
          throw new Error('the from output is not a number');
        }
        if (atRaised?.kind !== 'value' || typeof atRaised.value !== 'number') {
          throw new Error('the raised output is not a number');
        }
        expect(fromOutput.value - atRaised.value).toBeGreaterThan(TOLERANCE);
      }),
      { numRuns: RUNS },
    );
    // Guard against a vacuous run: the generator must produce pairs to check.
    expect(pairsChecked).toBeGreaterThan(0);
  });

  it('the narrowed pair lies inside the lowest-higher-value pair that the probes found', async () => {
    await fc.assert(
      fc.asyncProperty(arbAny, async (c) => {
        const narrowed = await check(c, c.cap);
        const probed = await check(c, 0);
        expect(narrowed.status).toBe(probed.status);
        if (narrowed.status !== 'broken') return;
        const probedPair = probed.broken?.pair;
        const narrowedPair = narrowed.broken?.pair;
        expect(narrowedPair === undefined).toBe(probedPair === undefined);
        if (probedPair === undefined || narrowedPair === undefined) return;
        if (c.cap === 0) {
          expect(narrowedPair).toEqual(probedPair);
          expect(narrowed.broken?.note).toBe('noNarrowing');
          return;
        }
        expect(narrowedPair.from).toBeGreaterThanOrEqual(probedPair.from);
        expect(narrowedPair.raised).toBeLessThanOrEqual(probedPair.raised);
      }),
      { numRuns: RUNS },
    );
  });
  it('the verdict, pair, note and narrowing runs equal an independent scan and bisection of the logged probes', async () => {
    // PR #60 review round 1, blocking 2. Round 2, should fix 5: the outcome counters that could
    // fail a correct implementation by seed are replaced by the fixed witnesses below.
    await fc.assert(
      fc.asyncProperty(arbAny, async (c) => {
        await againstOracle(c);
      }),
      { numRuns: RUNS },
    );
  });

  // PR #60 review round 2, should fix 5: one fixed witness per outcome, each checked in full
  // against the oracle as the drawn cases are.
  const flat = (rows: SheetFunction['rows'], budget: number, cap: number, count = 5): Case => ({
    min: 0,
    step: 1,
    count,
    loadIndex: 0,
    fn: { rows, otherwise: [{ kind: 'value', value: 0 }] },
    budget,
    cap,
  });
  const at = (value: number, answer: CellResult): SheetFunction['rows'][number] => ({
    when: [{ sheet: SHEET, address: 'A1', value }],
    then: [answer],
  });

  it('oracle witness: a flat table holds', async () => {
    expect((await againstOracle(flat([], 10, 10))).kind).toBe('holds');
  });

  it('oracle witness: a text output breaks with no pair', async () => {
    expect((await againstOracle(flat([at(3, { kind: 'value', value: 'text' })], 10, 10))).kind).toBe('nonNumber');
  });

  it('oracle witness: a cap that runs out keeps the narrowest pair with capRanOut', async () => {
    // Grid 0 to 8, load 0, budget 1 (the probe is 8), a drop only at 8, cap 2: runs 4 and 6.
    const want = await againstOracle(flat([at(8, { kind: 'value', value: -1 })], 1, 2, 9));
    expect(want).toMatchObject({ kind: 'pair', from: 6, raised: 8, note: 'capRanOut', mids: [4, 6] });
  });

  it('oracle witness: every member probed and the first pair at the lower range end', async () => {
    // Grid 0 to 3, load 3, budget 10: every member is probed; 0 answers 2 and 1 answers 0.
    const c: Case = { ...flat([at(0, { kind: 'value', value: 2 }), at(1, { kind: 'value', value: 0 })], 10, 10, 4), loadIndex: 3 };
    const want = await againstOracle(c);
    expect(want).toMatchObject({ kind: 'pair', probedFrom: 0, from: 0, raised: 1, note: undefined });
    const probed = (await checkLogged(c, 0)).requests.map((r) => valueOf(c, r));
    expect([...probed].sort((x, y) => x - y)).toEqual(gridOf(c));
  });

  it('a text middle stops narrowing with the stuck-pair note, as the oracle says', async () => {
    // PR #60 review round 1, blocking 2: grid 0 to 4, load 0, one probe at 4 that drops, text at 2.
    const c: Case = {
      min: 0,
      step: 1,
      count: 5,
      loadIndex: 0,
      fn: {
        rows: [
          { when: [{ sheet: SHEET, address: 'A1', value: 4 }], then: [{ kind: 'value', value: -1 }] },
          { when: [{ sheet: SHEET, address: 'A1', value: 2 }], then: [{ kind: 'value', value: 'text' }] },
        ],
        otherwise: [{ kind: 'value', value: 0 }],
      },
      budget: 1,
      cap: 5,
    };
    const probeLog = (await checkLogged(c, 0)).requests;
    expect(probeLog.map((r) => valueOf(c, r))).toEqual([0, 4]);
    const want = expectedOf(c, [0, 4], c.cap);
    expect(want).toMatchObject({ kind: 'pair', from: 0, raised: 4, note: 'pairNotNarrowed', mids: [2] });
    const { result, requests } = await checkLogged(c, c.cap);
    expect(requests.map((r) => valueOf(c, r))).toEqual([0, 4, 2]);
    expect(result.broken?.pair).toEqual({ from: 0, raised: 4 });
    expect(result.broken?.note).toBe('pairNotNarrowed');
  });

  it('the first pair is the lowest drop when every member is probed (Requirement 10.1)', async () => {
    // PR #60 review round 1, blocking 2: probes 0, 1, 2 and 3 answer 2, 0, 2 and 0.
    const c: Case = {
      min: 0,
      step: 1,
      count: 4,
      loadIndex: 3,
      fn: {
        rows: [0, 1, 2].map((i) => ({
          when: [{ sheet: SHEET, address: 'A1', value: i }],
          then: [{ kind: 'value', value: i % 2 === 0 ? 2 : 0 } as CellResult],
        })),
        otherwise: [{ kind: 'value', value: 0 }],
      },
      budget: 10,
      cap: 10,
    };
    const result = await check(c, c.cap);
    expect(result.status).toBe('broken');
    expect(result.broken?.pair).toEqual({ from: 0, raised: 1 });
    expect(result.broken?.note).toBeUndefined();
  });
});
