// IAC-539, criterion 4: the refund and rebooking rule, on generated inputs, through Coldspot's own
// formula engine. The two commission samples are loaded from `public/samples` into the in-process
// port, which runs the real engine (no stand-in sheet function).
//
// It carries no design property number. rules-check Property 12 checks the runs of an offsetting
// rule through a fake port, and Property 34 checks the sample figures as examples. This file adds
// generated inputs on the real engine:
// - the correct sheet: a refund of R in month 2 and the same rebooking in month 3 leave the pay
//   cell as it is with no refund, for any month 1 amount X from 0 to 50,000,000 and any R from
//   0.01 to 50,000,000, in cents (wider than the bundled ranges, and R may exceed X);
// - the AI-built sheet: inside the bundled ranges (X from 10,000,000 to 20,000,000, R from
//   5,000,000 to 10,000,000, in cents, not only grid members) the same pair raises the pay;
// - `checkRule`, with generated probe ranges and budgets, holds on the correct sheet after at least
//   a Reference and a changed run, and is Broken on the AI-built one. The Broken detail is checked
//   against direct engine runs: its inputs are X, -R and +R, X is a member of the Base_Cell grid
//   (the generated series, its max or the load value; 0 is a member only on the series, since
//   every generated min is 0 or above) and R of the refund grid (the series without 0, or its
//   max). Its actual value is the pay for them and its expected value the pay for X, 0, 0. Every
//   generated refund range has a max above 0. A refund range of 0 to 0 has no pair,
//   so it is pinned on its own: the check holds after the Baseline_Run alone, on both sheets
//   (PR #72 review round 1, blocking).
//
// Amounts with cents, and every probe max and resolution, are computed in whole cents and divided by
// 100 once, so each is the decimal it names. Whole-dollar amounts and probe minimums are integers
// already (PR #72 review round 1, should fix 3).
//
// Oracle: direct runs of the engine and the equality tolerance of the rule code
// (`EQUALITY_TOLERANCE`), compared here, not through the judge.
//
// Limits: the port is the in-process fake worker over the real engine, so this shows the engine
// and the check code, not a browser's Worker. Only the bundled rule's cells are probed (month 1 to
// 3 on Tracker!B19:B21, pay on Tracker!M21), not a refund in any other month. The ranges are
// chosen from a probe of both sheets, not derived from the plan.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importWorkbook } from '../../import/importWorkbook';
import type { WorkbookModel } from '../../model/workbook';
import { SAMPLE_WORKBOOKS, type SampleId } from '../../samples/manifest';
import { createInProcessEnginePort, type InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { buildCellIndex } from '../cellIndex';
import { checkRule } from '../check/checkRule';
import type { CheckDeps } from '../check/context';
import { EQUALITY_TOLERANCE } from '../types';
import type { ProbeRangeInput, Rule } from '../types';
import { OFFSET_RULE } from './bundledRules';
import { AI_BUILT_CELLS, CORRECT_CELLS } from './sampleAddresses';

const RUNS = { numRuns: 100 } as const;
const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

type Commission = 'commission-correct' | 'commission-ai-built';

interface Loaded {
  model: WorkbookModel;
  made: InProcessEnginePort;
}

const loaded = new Map<Commission, Loaded>();

function get(id: Commission): Loaded {
  const found = loaded.get(id);
  if (found === undefined) throw new Error(`${id} was not loaded`);
  return found;
}

function fileOf(id: SampleId): string {
  const entry = SAMPLE_WORKBOOKS.find((s) => s.id === id);
  if (entry === undefined) throw new Error(`no manifest entry for ${id}`);
  return entry.fileName;
}

// The pay on Tracker!M21 for month 1 to 3 set to a, b and c.
async function pay(id: Commission, a: number, b: number, c: number): Promise<number> {
  const ran = await get(id).made.port.run({
    inputs: [
      { sheet: 'Tracker', address: 'B19', value: a },
      { sheet: 'Tracker', address: 'B20', value: b },
      { sheet: 'Tracker', address: 'B21', value: c },
    ],
    outputs: [{ sheet: 'Tracker', address: 'M21' }],
  });
  if (ran.kind !== 'outcome') throw new Error(`${id}: the run gave ${ran.kind}`);
  const cell = ran.outcome.results[0];
  if (cell?.kind !== 'value' || typeof cell.value !== 'number') throw new Error(`${id}: ${JSON.stringify(cell)}`);
  return cell.value;
}

// An amount in cents from `min` to `max` dollars, built in whole cents and divided once.
const cents = (min: number, max: number): fc.Arbitrary<number> =>
  fc
    .tuple(fc.integer({ min, max }), fc.integer({ min: 0, max: 99 }))
    .map(([d, c]) => (d === max ? d : (d * 100 + c) / 100));

// A probe range with its bounds and resolution also kept in whole cents, for the grid checks.
interface CentRange {
  range: ProbeRangeInput;
  minCents: number;
  maxCents: number;
  resolutionCents: number;
}

const arbRange = (minFloor: number, minCeil: number): fc.Arbitrary<CentRange> =>
  fc
    .record({
      min: fc.integer({ min: minFloor, max: minCeil }),
      resolutionCents: fc.constantFrom(1, 100, 100_000, 100_000_000),
      steps: fc.integer({ min: 0, max: 30 }),
    })
    .map(({ min, resolutionCents, steps }) => {
      const minCents = min * 100;
      const maxCents = minCents + steps * resolutionCents;
      return {
        range: { min, max: maxCents / 100, resolution: resolutionCents / 100 },
        minCents,
        maxCents,
        resolutionCents,
      };
    });

const arbCheck = fc.record({
  base: arbRange(0, 20_000_000),
  refund: arbRange(0, 10_000_000).filter((r) => r.maxCents > 0),
  budget: fc.integer({ min: 2, max: 60 }),
});

// The value in whole cents, or undefined when it is not exactly the double of a whole number of
// cents, so a neighbouring double such as 1.0000000000000002 is not taken for 1.00 (PR #72 review
// round 2, should fix 2).
function toCents(value: number): number | undefined {
  const c = Math.round(value * 100);
  return value === c / 100 ? c : undefined;
}

const onSeries = (c: number, r: CentRange): boolean =>
  c >= r.minCents && c <= r.maxCents && (c - r.minCents) % r.resolutionCents === 0;

// The load value of a number cell of the model.
function loadOf(id: Commission, sheet: string, address: string): number {
  const cell = get(id).model.sheets.find((s) => s.name === sheet)?.cells.find((c) => c.address === address);
  if (cell?.kind !== 'constant' || cell.value.type !== 'number') throw new Error(`${sheet}!${address} is not a number`);
  return cell.value.value;
}

function depsFor(id: Commission, budget: number): CheckDeps {
  const { model, made } = get(id);
  return {
    port: made.port,
    index: buildCellIndex(model),
    config: { probeBudget: budget, narrowingCap: budget },
    clock: (): number => 0,
    yieldToPage: (): Promise<void> => Promise.resolve(),
    untilNotLoading: (): Promise<void> => Promise.resolve(),
    isLoading: (): boolean => false,
    isCurrent: (): boolean => true,
    isCheckCurrent: (): boolean => true,
    report: (): void => undefined,
    checkId: 1,
  };
}

function ruleFor(id: Commission, base: ProbeRangeInput, refund: ProbeRangeInput): Rule {
  const spec = OFFSET_RULE(id === 'commission-correct' ? CORRECT_CELLS : AI_BUILT_CELLS);
  if (spec.kind !== 'unchanged' || spec.pattern !== 'offsettingPair') throw new Error('not an offsetting pair rule');
  return { id: 1, revision: 1, spec: { ...spec, base: { ...spec.base, probe: base }, refundAmount: refund } };
}

beforeAll(async () => {
  for (const id of ['commission-correct', 'commission-ai-built'] as const) {
    const fileName = fileOf(id);
    const imported = importWorkbook(new Uint8Array(readFileSync(resolve(root, 'public/samples', fileName))), fileName);
    if (!imported.ok) throw new Error(`${fileName} did not import`);
    const made = await createInProcessEnginePort(imported.model, { notices: imported.notices });
    loaded.set(id, { model: imported.model, made });
  }
});

afterAll(() => {
  for (const { made } of loaded.values()) made.close();
});

describe('refund and rebooking on the real engine (IAC-539, criterion 4)', () => {
  it('leaves the correct sheet pay unchanged for any month 1 amount and refund', async () => {
    await fc.assert(
      fc.asyncProperty(cents(0, 50_000_000), cents(0, 50_000_000).filter((r) => r > 0), async (x, r) => {
        const reference = await pay('commission-correct', x, 0, 0);
        const changed = await pay('commission-correct', x, 0 - r, r);
        expect(Math.abs(changed - reference)).toBeLessThanOrEqual(EQUALITY_TOLERANCE);
      }),
      RUNS,
    );
  });

  it('raises the AI-built sheet pay for every amount in the bundled ranges', async () => {
    await fc.assert(
      fc.asyncProperty(cents(10_000_000, 20_000_000), cents(5_000_000, 10_000_000), async (x, r) => {
        const reference = await pay('commission-ai-built', x, 0, 0);
        const changed = await pay('commission-ai-built', x, 0 - r, r);
        expect(changed - reference).toBeGreaterThan(EQUALITY_TOLERANCE);
      }),
      RUNS,
    );
  });

  it('holds on the correct sheet for generated probe ranges and budgets', async () => {
    await fc.assert(
      fc.asyncProperty(arbCheck, async ({ base, refund, budget }) => {
        const result = await checkRule(depsFor('commission-correct', budget), ruleFor('commission-correct', base.range, refund.range));
        if (typeof result === 'string') throw new Error(`the check gave ${result}`);
        expect(result.status).toBe('holds');
        expect(result.broken).toBeUndefined();
        // The Baseline_Run, a Reference and a changed run at least (should fix 1).
        expect(result.scenariosTried).toBeGreaterThanOrEqual(3);
      }),
      RUNS,
    );
  });

  it('is Broken on the AI-built sheet, with a detail that direct engine runs confirm', async () => {
    await fc.assert(
      fc.asyncProperty(arbCheck, async ({ base, refund, budget }) => {
        const result = await checkRule(depsFor('commission-ai-built', budget), ruleFor('commission-ai-built', base.range, refund.range));
        if (typeof result === 'string') throw new Error(`the check gave ${result}`);
        expect(result.status).toBe('broken');
        const broken = result.broken;
        if (broken === undefined) throw new Error('no broken detail');
        expect(broken.cell).toEqual({ sheet: 'Tracker', address: 'M21' });
        expect(broken.inputs.map((i) => i.cell)).toEqual([
          { sheet: 'Tracker', address: 'B19' },
          { sheet: 'Tracker', address: 'B20' },
          { sheet: 'Tracker', address: 'B21' },
        ]);
        const [x, minusR, r] = broken.inputs.map((i) => i.value);
        if (typeof x !== 'number' || typeof minusR !== 'number' || typeof r !== 'number') {
          throw new Error(`unexpected inputs ${JSON.stringify(broken.inputs)}`);
        }
        expect(r).toBeGreaterThan(0);
        expect(minusR).toBe(0 - r);
        // X and R come from the generated grids, not from anywhere else (round 1, should fix 2).
        const xc = toCents(x);
        const rc = toCents(r);
        if (xc === undefined || rc === undefined) throw new Error(`not whole cents: ${String(x)}, ${String(r)}`);
        const loadCents = toCents(loadOf('commission-ai-built', 'Tracker', 'B19'));
        // 0 is on the series when it is in range, so it needs no case of its own (round 2, should fix 1).
        expect(xc === loadCents || xc === base.maxCents || onSeries(xc, base), `X ${String(x)}`).toBe(true);
        expect(rc === refund.maxCents || onSeries(rc, refund), `R ${String(r)}`).toBe(true);
        if (broken.actual.kind !== 'number') throw new Error(`unexpected actual ${JSON.stringify(broken.actual)}`);
        if (broken.expected.kind !== 'observed' || broken.expected.value.kind !== 'number') {
          throw new Error(`unexpected expected ${JSON.stringify(broken.expected)}`);
        }
        expect(broken.actual.value).toBe(await pay('commission-ai-built', x, minusR, r));
        expect(broken.expected.value.value).toBe(await pay('commission-ai-built', x, 0, 0));
        expect(Math.abs(broken.actual.value - broken.expected.value.value)).toBeGreaterThan(EQUALITY_TOLERANCE);
      }),
      RUNS,
    );
  });

  // The loads of months 2 and 3 are 0, so there is no Load_Derived_Amount, and a refund range of 0
  // to 0 has no R above 0: no pair is sent (round 1, blocking).
  for (const id of ['commission-correct', 'commission-ai-built'] as const) {
    it(`${id}: a refund range of 0 to 0 holds after the Baseline_Run alone`, async () => {
      expect(loadOf(id, 'Tracker', 'B20')).toBe(0);
      expect(loadOf(id, 'Tracker', 'B21')).toBe(0);
      const zero: ProbeRangeInput = { min: 0, max: 0, resolution: 1 };
      const result = await checkRule(depsFor(id, 10), ruleFor(id, { min: 0, max: 0, resolution: 1 }, zero));
      if (typeof result === 'string') throw new Error(`the check gave ${result}`);
      expect(result.status).toBe('holds');
      expect(result.scenariosTried).toBe(1);
    });
  }
});
