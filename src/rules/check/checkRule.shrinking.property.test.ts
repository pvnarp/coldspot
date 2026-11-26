/**
 * Feature: rules-check, Property 20: Shrinking never ends with a larger scenario
 * Validates: Requirements 10.6, 11.1, 11.5, 11.8, 11.9, 19.3
 *
 * Generator: Bounds, Totals, Resort and offsetting rules, and a Direction rule whose break is an
 * error or text (a break that is not a number, which is shrunk by the same procedure). Each rule
 * has a small workbook, a generated grid per Input_Cell, a probe budget of 3 to 40 and a narrowing
 * cap of 0 to 40. The answers come from a sheet function as plain data (a table of rows, so a
 * failing table shrinks row by row). The rows name one or two assigned values, taken mostly from
 * the ends of the grids, so that the probes hit a break often and narrowing has work to do.
 *
 * Oracle, written here and not taken from the code under test:
 * - the log of every request the fake port received, in order (the order a scenario was tried);
 * - a judge over a request that evaluates the table directly (`evalSheetFunction`): Bounds is
 *   outside lower and upper by more than 0.000001, Totals is a non-number Row_Cell or Total_Cell
 *   or a sum that differs by more than 0.000001, Direction is a non-number, and Resort and
 *   offsetting differ from the Reference (the Baseline_Run, or the run at X with R of 0);
 * - a separate Smallness_Order key: changed count, total distance, the changed indexes, then the
 *   position in the log (for the offsetting pair: R, distance of X from the load value, then the
 *   position in the log).
 *
 * Checks:
 * - a rule is Broken exactly when some request in the log breaks by the oracle's judge;
 * - the reported Breaking_Input is a scenario that was tried, and re-run from the reported values
 *   it breaks again, with an actual value equal to the re-run value;
 * - no breaking scenario in the log is smaller than the reported one under the Smallness_Order,
 *   and the reported one is not larger than the first breaking scenario, which is the one
 *   narrowing started from;
 * - a Direction break by a non-number has no from value (no pair);
 * - a Resort result holds the same rows as the load arrangement.
 * A fixed example shows a break that shrinks from three changed cells to two.
 *
 * Limits: the answers come from a table in a fake port, not from the real engine. Distances are
 * sums of small whole numbers and halves, so they are exact, and text and boolean Input_Cells
 * are not generated. Tries that the cache answered are not in the log, which is also the order
 * of the scenarios tried.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, InputAssignment, ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort, evalSheetFunction } from '../../testing/fakeScenarioPort';
import type { SheetFunction, SheetFunctionRow } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import type { InputListEntry, Observed, Rule, RuleResult, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps } from './context';

const RUNS = 200;
const TOLERANCE = 0.000001;
const SHEET = 'Sheet1';

type Kind = 'bounds' | 'totals' | 'direction' | 'resort' | 'offsetting';

interface Case {
  readonly kind: Kind;
  readonly model: WorkbookModel;
  readonly spec: RuleSpec;
  readonly fn: SheetFunction;
  readonly budget: number;
  readonly cap: number;
  /** The slot cells in Rule_Cell_Order (offsetting: Base, Refund, Rebooking). */
  readonly slotAddresses: readonly string[];
  /** The load value of each slot. */
  readonly loads: readonly number[];
}

// ---- Small builders ----

const num = (n: number): CellResult => ({ kind: 'value', value: n });
const text = (s: string): CellResult => ({ kind: 'value', value: s });
const divError: CellResult = { kind: 'error', code: '#DIV/0!' };
const asg = (address: string, value: number): InputAssignment => ({ sheet: SHEET, address, value });
const constant = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});
const formula = (address: string, f: string): CellModel => ({ address, kind: 'formula', formula: f });
const cellRef = (address: string): { sheet: string; address: string } => ({ sheet: SHEET, address });

function entriesOf(list: readonly InputListEntry[]): [InputListEntry, ...InputListEntry[]] {
  const [head, ...rest] = list;
  if (head === undefined) throw new Error('an input list is never empty');
  return [head, ...rest];
}

function modelOf(cells: CellModel[]): WorkbookModel {
  return {
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [{ name: SHEET, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}

// ---- Generators ----

// Small picks are favoured, and the pools list the ends of a grid first, so the required probes
// (min, max, every cell at min, every cell at max) hit the rows of the table often.
const arbPick: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.nat(2) },
  { weight: 1, arbitrary: fc.nat() },
);
const arbBudget: fc.Arbitrary<number> = fc.integer({ min: 3, max: 40 });
const arbCap: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 8 }) },
  { weight: 2, arbitrary: fc.integer({ min: 9, max: 40 }) },
);

interface RawRow {
  readonly conds: readonly { slot: number; pick: number }[];
  readonly then: readonly CellResult[];
}

const arbRawRows = (arbThen: fc.Arbitrary<readonly CellResult[]>): fc.Arbitrary<RawRow[]> =>
  fc.array(
    fc.record({
      conds: fc.array(fc.record({ slot: fc.nat(), pick: arbPick }), { minLength: 1, maxLength: 2 }),
      then: arbThen,
    }),
    { maxLength: 8 },
  );

function rowsFrom(
  raw: readonly RawRow[],
  pools: readonly (readonly number[])[],
  addresses: readonly string[],
): SheetFunctionRow[] {
  const rows: SheetFunctionRow[] = [];
  for (const r of raw) {
    const when: InputAssignment[] = [];
    for (const c of r.conds) {
      const s = c.slot % pools.length;
      const pool = pools[s];
      const address = addresses[s];
      if (pool === undefined || address === undefined || pool.length === 0) continue;
      if (when.some((w) => w.address === address)) continue;
      const value = pool[c.pick % pool.length];
      if (value === undefined) continue;
      when.push(asg(address, value));
    }
    if (when.length > 0) rows.push({ when, then: r.then });
  }
  return rows;
}

const arbBoundsThen: fc.Arbitrary<readonly CellResult[]> = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: -3, max: 3 }).map((n) => [num(n)]) },
  { weight: 1, arbitrary: fc.constant([divError]) },
  { weight: 1, arbitrary: fc.constant([text('x')]) },
);
const arbTotalsThen: fc.Arbitrary<readonly CellResult[]> = fc.oneof(
  { weight: 2, arbitrary: fc.constant([num(3), num(1), num(2)]) },
  {
    weight: 3,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }))
      .map((t) => t.map(num)),
  },
  {
    weight: 1,
    arbitrary: fc.integer({ min: 0, max: 2 }).map((k) => [0, 1, 2].map((i) => (i === k ? divError : num(i + 1)))),
  },
);
const arbDirectionThen: fc.Arbitrary<readonly CellResult[]> = fc.oneof(
  fc.constant([divError]),
  fc.constant([text('x')]),
);
const arbSameOrNot: fc.Arbitrary<readonly CellResult[]> = fc.oneof(
  { weight: 2, arbitrary: fc.constant([num(100)]) },
  { weight: 2, arbitrary: fc.constant([num(101)]) },
  { weight: 1, arbitrary: fc.constant([divError]) },
);

interface Inp {
  readonly min: number;
  readonly step: number;
  readonly count: number;
  readonly loadPick: number;
}
const arbInp: fc.Arbitrary<Inp> = fc.record({
  min: fc.integer({ min: -5, max: 5 }),
  step: fc.constantFrom(1, 0.5, 2),
  count: fc.integer({ min: 2, max: 12 }),
  loadPick: fc.nat(),
});
const valueAt = (p: Inp, k: number): number => p.min + k * p.step;
const loadOf = (p: Inp): number => valueAt(p, p.loadPick % p.count);
const maxOf = (p: Inp): number => valueAt(p, p.count - 1);

/** The grid values other than the load, the two ends first. */
function poolOf(p: Inp): number[] {
  const all = Array.from({ length: p.count }, (_unused, k) => valueAt(p, k));
  return [...new Set([p.min, maxOf(p), ...all])].filter((v) => v !== loadOf(p));
}

function arbNumericCase(
  kind: 'bounds' | 'totals' | 'direction',
  arbThen: fc.Arbitrary<readonly CellResult[]>,
  maxInputs: number,
): fc.Arbitrary<Case> {
  return fc
    .record({
      inps: fc.array(arbInp, { minLength: 1, maxLength: maxInputs }),
      raw: arbRawRows(arbThen),
      budget: arbBudget,
      cap: arbCap,
    })
    .map((g): Case => {
      const addresses = g.inps.map((_unused, i) => `A${String(i + 1)}`);
      const loads = g.inps.map(loadOf);
      const cells: CellModel[] = g.inps.map((p, i) => constant(`A${String(i + 1)}`, loadOf(p)));
      const probeOf = (p: Inp): { min: number; max: number; resolution: number } => ({
        min: p.min,
        max: maxOf(p),
        resolution: p.step,
      });
      let spec: RuleSpec;
      let otherwise: CellResult[];
      if (kind === 'direction') {
        const first = g.inps[0];
        if (first === undefined) throw new Error('no input');
        cells.push(formula('B1', 'A1'));
        spec = { kind: 'direction', input: { cell: cellRef('A1'), probe: probeOf(first) }, watched: cellRef('B1') };
        otherwise = [num(0)];
      } else if (kind === 'bounds') {
        cells.push(formula('B1', 'A1'));
        spec = {
          kind: 'bounds',
          watched: cellRef('B1'),
          lower: -1,
          upper: 1,
          inputs: entriesOf(g.inps.map((p, i) => ({ target: { sheet: SHEET, range: `A${String(i + 1)}` }, probe: probeOf(p) }))),
        };
        otherwise = [num(0)];
      } else {
        cells.push(formula('B1', 'A1'), formula('B2', 'A1'), formula('B3', 'B1+B2'));
        spec = {
          kind: 'totals',
          total: cellRef('B3'),
          rows: [{ sheet: SHEET, range: 'B1:B2' }],
          inputs: entriesOf(g.inps.map((p, i) => ({ target: { sheet: SHEET, range: `A${String(i + 1)}` }, probe: probeOf(p) }))),
        };
        otherwise = [num(3), num(1), num(2)];
      }
      const fn: SheetFunction = { rows: rowsFrom(g.raw, g.inps.map(poolOf), addresses), otherwise };
      return {
        kind,
        model: modelOf(cells),
        spec,
        fn,
        budget: g.budget,
        cap: g.cap,
        slotAddresses: addresses,
        loads,
      };
    });
}

const arbResortCase: fc.Arbitrary<Case> = fc
  .record({
    loads: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 3, maxLength: 4 }),
    raw: arbRawRows(arbSameOrNot),
    budget: arbBudget,
    cap: arbCap,
  })
  .map((g): Case => {
    const addresses = g.loads.map((_unused, i) => `A${String(i + 1)}`);
    const distinct = [...new Set(g.loads)];
    const pools = g.loads.map((load) => distinct.filter((v) => v !== load));
    const cells: CellModel[] = g.loads.map((v, i) => constant(`A${String(i + 1)}`, v));
    cells.push(formula('B1', 'SUM(A1:A3)'));
    return {
      kind: 'resort',
      model: modelOf(cells),
      spec: {
        kind: 'unchanged',
        pattern: 'resort',
        watched: cellRef('B1'),
        sortBlock: { sheet: SHEET, range: `A1:A${String(g.loads.length)}` },
      },
      fn: { rows: rowsFrom(g.raw, pools, addresses), otherwise: [num(100)] },
      budget: g.budget,
      cap: g.cap,
      slotAddresses: addresses,
      loads: g.loads,
    };
  });

const arbOffsettingCase: fc.Arbitrary<Case> = fc
  .record({
    baseMin: fc.integer({ min: -3, max: 3 }),
    baseRes: fc.constantFrom(0.5, 1, 2),
    baseSteps: fc.integer({ min: 1, max: 6 }),
    baseLoadPick: fc.nat(),
    refundMin: fc.constantFrom(0, 1, 2),
    refundRes: fc.constantFrom(0.5, 1),
    refundSteps: fc.integer({ min: 1, max: 6 }),
    derived: fc.integer({ min: 1, max: 5 }),
    raw: fc.array(
      fc.record({ useX: fc.boolean(), xPick: arbPick, rPick: arbPick, then: arbSameOrNot }),
      { maxLength: 8 },
    ),
    budget: arbBudget,
    cap: arbCap,
  })
  .map((g): Case => {
    const baseMax = g.baseMin + g.baseSteps * g.baseRes;
    const refundMax = g.refundMin + g.refundSteps * g.refundRes;
    const baseLoad = g.baseMin + (g.baseLoadPick % (g.baseSteps + 1)) * g.baseRes;
    const baseGrid = Array.from({ length: g.baseSteps + 1 }, (_unused, k) => g.baseMin + k * g.baseRes);
    const refundGrid = Array.from({ length: g.refundSteps + 1 }, (_unused, k) => g.refundMin + k * g.refundRes);
    const xPool = [...new Set([g.baseMin, baseMax, baseLoad, ...baseGrid])];
    const rPool = [...new Set([refundMax, ...(g.refundMin > 0 ? [g.refundMin] : []), g.derived, ...refundGrid])].filter(
      (v) => v > 0,
    );
    const rows: SheetFunctionRow[] = [];
    for (const r of g.raw) {
      const rv = rPool[r.rPick % rPool.length];
      const xv = xPool[r.xPick % xPool.length];
      if (rv === undefined || xv === undefined) continue;
      rows.push({ when: r.useX ? [asg('A1', xv), asg('C1', rv)] : [asg('C1', rv)], then: r.then });
    }
    return {
      kind: 'offsetting',
      model: modelOf([
        constant('A1', baseLoad),
        constant('B1', 0 - g.derived),
        constant('C1', g.derived),
        formula('D1', 'A1+B1+C1'),
      ]),
      spec: {
        kind: 'unchanged',
        pattern: 'offsettingPair',
        watched: cellRef('D1'),
        base: { cell: cellRef('A1'), probe: { min: g.baseMin, max: baseMax, resolution: g.baseRes } },
        refund: cellRef('B1'),
        rebooking: cellRef('C1'),
        refundAmount: { min: g.refundMin, max: refundMax, resolution: g.refundRes },
      },
      fn: { rows, otherwise: [num(100)] },
      budget: g.budget,
      cap: g.cap,
      slotAddresses: ['A1', 'B1', 'C1'],
      loads: [baseLoad, 0 - g.derived, g.derived],
    };
  });

const arbCase: fc.Arbitrary<Case> = fc.oneof(
  arbNumericCase('bounds', arbBoundsThen, 3),
  arbNumericCase('totals', arbTotalsThen, 3),
  arbNumericCase('direction', arbDirectionThen, 1),
  arbResortCase,
  arbOffsettingCase,
);

// ---- The oracle ----

function toObs(r: CellResult): Observed {
  if (r.kind === 'error') return { kind: 'error', code: r.code };
  if (r.kind === 'value') {
    const v = r.value;
    if (typeof v === 'number') return { kind: 'number', value: v };
    if (typeof v === 'string') return { kind: 'text', value: v };
    if (typeof v === 'boolean') return { kind: 'boolean', value: v };
    return { kind: 'empty' };
  }
  throw new Error('a cannot-test answer is not generated');
}

function sameObs(a: Observed, b: Observed): boolean {
  if (a.kind === 'number' && b.kind === 'number') return Math.abs(a.value - b.value) <= TOLERANCE;
  if (a.kind === 'error' && b.kind === 'error') return a.code === b.code;
  if (a.kind === 'text' && b.kind === 'text') return a.value === b.value;
  if (a.kind === 'boolean' && b.kind === 'boolean') return a.value === b.value;
  return a.kind === 'empty' && b.kind === 'empty';
}

const answersOf = (c: Case, request: ScenarioRequest): Observed[] =>
  evalSheetFunction(c.fn, request).map(toObs);

function slotsOf(c: Case, request: ScenarioRequest): number[] {
  return c.slotAddresses.map((address, i) => {
    const found = request.inputs.find((a) => a.address === address);
    if (found === undefined) return c.loads[i] ?? 0;
    if (typeof found.value !== 'number') throw new Error('a slot is not a number');
    return found.value;
  });
}

/** The Reference answer of a request: the Baseline_Run for Resort, the run at X with R of 0 for offsetting. */
function referenceOf(c: Case, request: ScenarioRequest, outputs: ScenarioRequest['outputs']): Observed | undefined {
  if (c.kind === 'resort') return answersOf(c, { inputs: [], outputs })[0];
  if (c.kind === 'offsetting') {
    const x = slotsOf(c, request)[0] ?? 0;
    return answersOf(c, { inputs: [asg('A1', x), asg('B1', 0), asg('C1', 0)], outputs })[0];
  }
  return undefined;
}

function breaksAt(c: Case, request: ScenarioRequest, outputs: ScenarioRequest['outputs']): boolean {
  if (request.inputs.length === 0) return false;
  const answers = answersOf(c, request);
  const first = answers[0];
  if (first === undefined) throw new Error('no answer');
  switch (c.kind) {
    case 'bounds':
      return !(first.kind === 'number' && first.value >= -1 - TOLERANCE && first.value <= 1 + TOLERANCE);
    case 'direction':
      return first.kind !== 'number';
    case 'totals': {
      let sum = 0;
      for (const row of answers.slice(1)) {
        if (row.kind !== 'number') return true;
        sum += row.value;
      }
      return first.kind !== 'number' || Math.abs(sum - first.value) > TOLERANCE;
    }
    case 'resort':
      return !sameObs(first, referenceOf(c, request, outputs) ?? first);
    case 'offsetting': {
      const slots = slotsOf(c, request);
      if (slots[2] === 0) return false;
      const reference = referenceOf(c, request, outputs);
      return reference !== undefined && !sameObs(first, reference);
    }
  }
}

/** The oracle's Smallness_Order key. Smaller is smaller; the log position is the try order. */
function keyOf(c: Case, slots: readonly number[], logIndex: number): number[] {
  if (c.kind === 'offsetting') {
    return [slots[2] ?? 0, Math.abs((slots[0] ?? 0) - (c.loads[0] ?? 0)), logIndex];
  }
  const changed: number[] = [];
  let distance = 0;
  slots.forEach((v, i) => {
    const load = c.loads[i] ?? 0;
    if (v === load) return;
    changed.push(i);
    distance += Math.abs(v - load);
  });
  return [changed.length, distance, ...changed, logIndex];
}

function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return a.length - b.length;
}

// ---- Running a case ----

function depsFor(port: FakeScenarioPort, c: Case): CheckDeps {
  return {
    port,
    index: buildCellIndex(c.model),
    config: { probeBudget: c.budget, narrowingCap: c.cap },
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

async function runCase(c: Case): Promise<{ result: RuleResult; log: readonly ScenarioRequest[] }> {
  const port = new FakeScenarioPort({ fn: c.fn });
  const rule: Rule = { id: 1, revision: 1, spec: c.spec };
  const result = await checkRule(depsFor(port, c), rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
  return { result, log: port.log };
}

/** Checks one finished rule against the oracle. Returns whether the shrunk scenario is smaller than the first break. */
function verify(c: Case, result: RuleResult, log: readonly ScenarioRequest[]): { broken: boolean; improved: boolean } {
  const outputs = log[0]?.outputs;
  if (outputs === undefined) throw new Error('no Baseline_Run');
  const breaking: number[] = [];
  log.forEach((request, i) => {
    if (i > 0 && breaksAt(c, request, outputs)) breaking.push(i);
  });

  // Broken exactly when some scenario sent breaks.
  if (breaking.length === 0) {
    expect(result.status).toBe('holds');
    return { broken: false, improved: false };
  }
  expect(result.status).toBe('broken');
  const broken = result.broken;
  if (broken === undefined) throw new Error('a Broken result has no broken detail');

  // The reported Breaking_Input, as slot values in Rule_Cell_Order.
  const reported = broken.inputs.map((input) => {
    if (typeof input.value !== 'number') throw new Error('a reported value is not a number');
    return input.value;
  });
  expect(reported).toHaveLength(c.slotAddresses.length === 0 ? 0 : c.kind === 'direction' ? 1 : c.slotAddresses.length);

  // It was tried: some breaking request in the log has exactly these slots.
  const reportedLog = breaking.find((i) => {
    const request = log[i];
    if (request === undefined) return false;
    const slots = slotsOf(c, request);
    return slots.length === reported.length && slots.every((v, k) => v === reported[k]);
  });
  if (reportedLog === undefined) throw new Error('the reported scenario is not a breaking scenario that was tried');

  // No breaking scenario tried is smaller, and the result is not larger than the first break.
  const reportedKey = keyOf(c, reported, reportedLog);
  for (const i of breaking) {
    const request = log[i];
    if (request === undefined) continue;
    expect(compareKeys(reportedKey, keyOf(c, slotsOf(c, request), i))).toBeLessThanOrEqual(0);
  }
  const firstIndex = breaking[0];
  const firstRequest = firstIndex === undefined ? undefined : log[firstIndex];
  if (firstIndex === undefined || firstRequest === undefined) throw new Error('no first break');
  const firstKey = keyOf(c, slotsOf(c, firstRequest), firstIndex);
  expect(compareKeys(reportedKey, firstKey)).toBeLessThanOrEqual(0);

  // Re-run from the reported values: it breaks again, and the actual value is the re-run value.
  const assigned: InputAssignment[] = c.slotAddresses.flatMap((address, i) => {
    const value = reported[i];
    if (value === undefined) return [];
    return c.kind === 'offsetting' || value !== c.loads[i] ? [asg(address, value)] : [];
  });
  const again: ScenarioRequest = { inputs: assigned, outputs };
  expect(breaksAt(c, again, outputs)).toBe(true);
  const answers = answersOf(c, again);
  const first = answers[0];
  if (first === undefined) throw new Error('no answer');
  if (c.kind === 'totals') {
    const rows = answers.slice(1);
    if (rows.some((r) => r.kind !== 'number')) {
      expect(broken.expected.kind).toBe('notCalculable');
    } else {
      expect(broken.expected.kind).toBe('sum');
      expect(broken.actual).toEqual(first);
    }
  } else {
    expect(broken.actual).toEqual(first);
  }
  if (c.kind === 'bounds') expect(broken.expected).toEqual({ kind: 'between', lower: -1, upper: 1 });
  if (c.kind === 'resort' || c.kind === 'offsetting') {
    const reference = referenceOf(c, again, outputs);
    if (reference === undefined) throw new Error('no Reference');
    expect(broken.expected).toEqual({ kind: 'observed', value: reference });
  }

  // A Direction break by a non-number shows no from value.
  if (c.kind === 'direction') expect(broken.pair).toBeUndefined();
  // A Resort result holds the rows of the load arrangement.
  if (c.kind === 'resort') expect([...reported].sort()).toEqual([...c.loads].sort());

  return { broken: true, improved: compareKeys(reportedKey, firstKey) < 0 };
}

describe('Property 20: Shrinking never ends with a larger scenario', () => {
  it('reports a breaking scenario that re-runs, that no tried breaking scenario beats, and that is not larger than the first break', async () => {
    const seen: Record<Kind, number> = { bounds: 0, totals: 0, direction: 0, resort: 0, offsetting: 0 };
    let improved = 0;
    await fc.assert(
      fc.asyncProperty(arbCase, async (c) => {
        const { result, log } = await runCase(c);
        const outcome = verify(c, result, log);
        if (outcome.broken) seen[c.kind] += 1;
        if (outcome.improved) improved += 1;
      }),
      { numRuns: RUNS },
    );
    // Guard against a vacuous run: every kind must reach a break, and shrinking must change a result.
    for (const kind of Object.keys(seen) as Kind[]) expect(seen[kind]).toBeGreaterThan(0);
    expect(improved).toBeGreaterThan(0);
  });
});

describe('Property 20: Shrinking never ends with a larger scenario, fixed example', () => {
  it('a break that needs two cells shrinks from three changed cells to two', async () => {
    // Three inputs on 0 to 10 with load 5. The output leaves [-1, 1] when A1 and A2 are both 10,
    // whatever A3 holds. No single-cell probe breaks, so the "every cell at max" probe breaks with
    // three changed cells, and the reset pass puts A3 back to 5.
    const probe = { min: 0, max: 10, resolution: 1 };
    const addresses = ['A1', 'A2', 'A3'];
    const c: Case = {
      kind: 'bounds',
      model: modelOf([
        constant('A1', 5),
        constant('A2', 5),
        constant('A3', 5),
        formula('B1', 'A1+A2+A3'),
      ]),
      spec: {
        kind: 'bounds',
        watched: cellRef('B1'),
        lower: -1,
        upper: 1,
        inputs: entriesOf(addresses.map((a) => ({ target: { sheet: SHEET, range: a }, probe }))),
      },
      fn: { rows: [{ when: [asg('A1', 10), asg('A2', 10)], then: [num(9)] }], otherwise: [num(0)] },
      budget: 40,
      cap: 40,
      slotAddresses: addresses,
      loads: [5, 5, 5],
    };
    const { result, log } = await runCase(c);
    expect(result.status).toBe('broken');
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([10, 10, 5]);
    expect(verify(c, result, log)).toEqual({ broken: true, improved: true });
  });
});
