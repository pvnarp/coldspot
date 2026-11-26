// Task 27.4, Property 34: the sample facts of Requirement 18 (example tests, no generator).
// Reads the real sample files, loads each into the in-process engine port and runs the bundled rule
// through `checkRule`. Oracle: the owner's figures as numeric values, except the AI-built pay figures
// 6,701.93 and 10,052.89, which are met when the value rounded to the cent equals the figure
// (Requirement 18, criterion 19).
//
// Not asserted on any cell: 6,701.90. It is the plan's pay at its printed rate, not a value in a
// cell of the AI-built sheet, and criterion 15 claims no load pay for the correct sheet. No test
// here states that the AI-built sheet is a Hidden_Mistake.
//
// Limits: the port is the in-process fake worker over the real formula engine. It does not show how
// a browser's Worker behaves.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importWorkbook } from '../../import/importWorkbook';
import type { Finding } from '../../model/findings';
import type { CellResult } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { SAMPLE_WORKBOOKS, type SampleId } from '../../samples/manifest';
import { createInProcessEnginePort, type InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { buildCellIndex } from '../cellIndex';
import { checkRule } from '../check/checkRule';
import type { CheckDeps } from '../check/context';
import { roundDecimalString } from '../number/plain';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleResult } from '../types';
import { BUNDLED_RULES } from './bundledRules';

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

interface Loaded {
  model: WorkbookModel;
  made: InProcessEnginePort;
}

const loaded = new Map<SampleId, Loaded>();
const results = new Map<SampleId, RuleResult>();

function fileOf(id: SampleId): string {
  const entry = SAMPLE_WORKBOOKS.find((s) => s.id === id);
  if (entry === undefined) throw new Error(`no manifest entry for ${id}`);
  return entry.fileName;
}

function get<T>(map: Map<SampleId, T>, id: SampleId): T {
  const found = map.get(id);
  if (found === undefined) throw new Error(`${id} was not loaded`);
  return found;
}

// The value rounded to the cent, half away from zero, on its decimal text. Pay here is positive.
function toCent(value: number): number {
  if (!(value >= 0)) throw new Error(`toCent expects a non-negative number, got ${String(value)}`);
  return Number(roundDecimalString(String(value), 2));
}

async function numberAt(
  id: SampleId,
  inputs: { sheet: string; address: string; value: number }[],
  sheet: string,
  address: string,
): Promise<number> {
  const ran = await get(loaded, id).made.port.run({ inputs, outputs: [{ sheet, address }] });
  if (ran.kind !== 'outcome') throw new Error(`${id}: the run gave ${ran.kind}`);
  const cell: CellResult | undefined = ran.outcome.results[0];
  if (cell?.kind !== 'value' || typeof cell.value !== 'number') throw new Error(`${id}: ${JSON.stringify(cell)}`);
  return cell.value;
}

const months = (a: number, b: number, c: number): { sheet: string; address: string; value: number }[] => [
  { sheet: 'Tracker', address: 'B19', value: a },
  { sheet: 'Tracker', address: 'B20', value: b },
  { sheet: 'Tracker', address: 'B21', value: c },
];
const deal = (amount: number): { sheet: string; address: string; value: number }[] => [
  { sheet: 'Deals', address: 'B13', value: amount },
];

function brokenOf(id: SampleId): NonNullable<RuleResult['broken']> {
  const broken = get(results, id).broken;
  if (broken === undefined) throw new Error(`${id} has no broken detail`);
  return broken;
}

function namesCell(finding: Finding, sheet: string, address: string): boolean {
  const same = (c: { sheet: string; address: string }): boolean => c.sheet === sheet && c.address === address;
  if (finding.kind === 'circularReference') return finding.cells.some((c) => same(c.cell));
  if (finding.kind === 'nameConflict' || finding.kind === 'outOfScope') return false;
  return same(finding.cell);
}

beforeAll(async () => {
  for (const [i, entry] of BUNDLED_RULES.entries()) {
    const fileName = fileOf(entry.sampleId);
    const imported = importWorkbook(new Uint8Array(readFileSync(resolve(root, 'public/samples', fileName))), fileName);
    if (!imported.ok) throw new Error(`${fileName} did not import`);
    const made = await createInProcessEnginePort(imported.model, { notices: imported.notices });
    loaded.set(entry.sampleId, { model: imported.model, made });
    const rule: Rule = { id: i + 1, revision: 1, spec: entry.spec };
    const deps: CheckDeps = {
      port: made.port,
      index: buildCellIndex(imported.model),
      config: defaultCheckConfig,
      clock: (): number => 0,
      yieldToPage: (): Promise<void> => Promise.resolve(),
      untilNotLoading: (): Promise<void> => Promise.resolve(),
      isLoading: (): boolean => false,
      isCurrent: (): boolean => true,
      isCheckCurrent: (): boolean => true,
      report: (): void => undefined,
      checkId: 1,
    };
    const result = await checkRule(deps, rule);
    if (typeof result === 'string') throw new Error(`${entry.sampleId}: the check gave ${result}`);
    results.set(entry.sampleId, result);
  }
});

afterAll(() => {
  for (const { made } of loaded.values()) made.close();
});

describe('Property 34: statuses (Requirement 18, criteria 4, 5, 6, 9, 11 and 13)', () => {
  for (const id of ['commission-correct', 'planted-clean'] as const) {
    it(`${id}: every bundled rule holds, with no Broken, Can't test or Not run result`, () => {
      const result = get(results, id);
      expect(result.status).toBe('holds');
      expect(result.broken).toBeUndefined();
      expect(result.cantTest).toBeUndefined();
      expect(result.notRun).toBeUndefined();
    });
  }

  for (const id of ['commission-ai-built', 'planted-more-sales-less-pay'] as const) {
    it(`${id}: the rule that targets the sample mistake is Broken`, () => {
      expect(get(results, id).status).toBe('broken');
    });
  }

  for (const entry of BUNDLED_RULES) {
    it(`${entry.sampleId}: the status equals the Expected_Status`, () => {
      expect(get(results, entry.sampleId).status).toBe(entry.expectedStatus);
    });
  }
});

describe('Property 34: the AI-built sheet (Requirement 18, criteria 7, 8, 19 and 20)', () => {
  it('breaks on Base 10,000,000, Refund -5,000,000 and Rebooking 5,000,000 on the pay cell', () => {
    const broken = brokenOf('commission-ai-built');
    expect(broken.cell).toEqual({ sheet: 'Tracker', address: 'M21' });
    expect(broken.inputs).toEqual([
      { cell: { sheet: 'Tracker', address: 'B19' }, value: 10_000_000 },
      { cell: { sheet: 'Tracker', address: 'B20' }, value: -5_000_000 },
      { cell: { sheet: 'Tracker', address: 'B21' }, value: 5_000_000 },
    ]);
  });

  it('has the expected value 6,701.93 and the actual value 10,052.89, each to the cent', () => {
    const broken = brokenOf('commission-ai-built');
    if (broken.expected.kind !== 'observed' || broken.expected.value.kind !== 'number') {
      throw new Error(`unexpected expected value ${JSON.stringify(broken.expected)}`);
    }
    if (broken.actual.kind !== 'number') throw new Error(`unexpected actual value ${JSON.stringify(broken.actual)}`);
    expect(toCent(broken.expected.value.value)).toBe(6701.93);
    expect(toCent(broken.actual.value)).toBe(10052.89);
  });

  it('pays 6,701.93 to the cent for months 10,000,000, 0 and 0', async () => {
    expect(toCent(await numberAt('commission-ai-built', months(10_000_000, 0, 0), 'Tracker', 'M21'))).toBe(6701.93);
  });

  it('pays 10,052.89 to the cent for months 10,000,000, -5,000,000 and 5,000,000', async () => {
    const pay = await numberAt('commission-ai-built', months(10_000_000, -5_000_000, 5_000_000), 'Tracker', 'M21');
    expect(toCent(pay)).toBe(10052.89);
  });
});

describe('Property 34: the planted pair (Requirement 18, criteria 10, 11, 12 and 14)', () => {
  const planted = 'planted-more-sales-less-pay' as const;
  const clean = 'planted-clean' as const;

  it('R07 with a deal of 97,500 is paid 8,750.00', async () => {
    expect(await numberAt(planted, deal(97_500), 'Statement', 'C8')).toBeCloseTo(8750, 6);
  });

  it('a deal of 102,500 raises R07 sales by 5,000 and pays 300.00 planted and 9,300.00 clean', async () => {
    expect(await numberAt(planted, deal(97_500), 'Statement', 'B8')).toBeCloseTo(97_500, 6);
    expect(await numberAt(planted, deal(102_500), 'Statement', 'B8')).toBeCloseTo(102_500, 6);
    expect(await numberAt(planted, deal(102_500), 'Statement', 'C8')).toBeCloseTo(300, 6);
    expect(await numberAt(clean, deal(102_500), 'Statement', 'C8')).toBeCloseTo(9300, 6);
  });

  it('both copies pay 9,000.00 at 100,000', async () => {
    expect(await numberAt(planted, deal(100_000), 'Statement', 'C8')).toBeCloseTo(9000, 6);
    expect(await numberAt(clean, deal(100_000), 'Statement', 'C8')).toBeCloseTo(9000, 6);
  });

  it('at 100,001 the clean copy pays 9,000.12 and the planted copy pays 0.12', async () => {
    expect(await numberAt(clean, deal(100_001), 'Statement', 'C8')).toBeCloseTo(9000.12, 6);
    expect(await numberAt(planted, deal(100_001), 'Statement', 'C8')).toBeCloseTo(0.12, 6);
  });

  it('breaks on the deal amount 100,001 raised from 100,000, expecting "not below 9,000.00", actual 0.12', () => {
    const broken = brokenOf(planted);
    expect(broken.cell).toEqual({ sheet: 'Statement', address: 'C8' });
    expect(broken.inputs).toEqual([{ cell: { sheet: 'Deals', address: 'B13' }, value: 100_001 }]);
    expect(broken.pair).toEqual({ from: 100_000, raised: 100_001 });
    if (broken.expected.kind !== 'notBelow') throw new Error(`unexpected expected value ${JSON.stringify(broken.expected)}`);
    expect(broken.expected.value).toBeCloseTo(9000, 6);
    if (broken.actual.kind !== 'number') throw new Error(`unexpected actual value ${JSON.stringify(broken.actual)}`);
    expect(broken.actual.value).toBeCloseTo(0.12, 6);
  });

  it('is a Hidden_Mistake: with no assignment the watched cell equals the clean copy', async () => {
    const outputs = [{ sheet: 'Statement', address: 'C8' }];
    const a = await get(loaded, planted).made.port.run({ inputs: [], outputs });
    const b = await get(loaded, clean).made.port.run({ inputs: [], outputs });
    if (a.kind !== 'outcome' || b.kind !== 'outcome') throw new Error('a baseline run did not give an outcome');
    expect(a.outcome.results).toEqual(b.outcome.results);
  });

  it('is a Hidden_Mistake: no Finding names the mistaken cell, in the planted sheet or its clean copy', () => {
    for (const id of [planted, clean]) {
      const findings = get(loaded, id).made.findings;
      expect(
        findings.filter((f) => namesCell(f, 'Statement', 'C8')),
        id,
      ).toEqual([]);
    }
  });
});
