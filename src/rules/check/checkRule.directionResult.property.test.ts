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
 * Limits: the answers come from a table in a fake port, not from the real engine. Only grids of
 * 2 to 60 positions are generated.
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
    cap: fc.integer({ min: 0, max: 40 }),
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

async function check(c: Case, narrowingCap: number): Promise<RuleResult> {
  const rule: Rule = { id: 1, revision: 1, spec: specOf(c) };
  const result = await checkRule(depsFor(new FakeScenarioPort({ fn: c.fn }), c, narrowingCap), rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
  return result;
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
  // The table and the port agree: the same function answers the same request.
  expect(answer.outcome.results).toEqual(evalSheetFunction(c.fn, request));
  return answer.outcome.results[0];
}

describe('Property 16: A Direction result is an adjacent grid pair that breaks again', () => {
  it('a reported pair is a pair of grid members, adjacent unless a note applies, and it breaks on a re-run', async () => {
    let pairsChecked = 0;
    await fc.assert(
      fc.asyncProperty(arbCase, async (c) => {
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
      fc.asyncProperty(arbCase, async (c) => {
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
});
