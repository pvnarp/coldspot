// PR #56 review round 1. Oracle: the owner's figures as numeric values (Requirement 18, criterion
// 19); the planted figures below are exact in the engine. Limit: the in-process port over the real
// engine, not a browser's Worker.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importWorkbook } from '../../import/importWorkbook';
import type { WorkbookModel } from '../../model/workbook';
import { SAMPLE_WORKBOOKS, SOURCE_NOTES, type SampleId } from '../../samples/manifest';
import { createInProcessEnginePort, type InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { findBreakingPairs } from '../../testing/plantedSweep';
import { EQUALITY_TOLERANCE } from '../types';
import { PLANTED_RULE } from './bundledRules';

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

function modelOf(id: SampleId): WorkbookModel {
  const entry = SAMPLE_WORKBOOKS.find((s) => s.id === id);
  if (entry === undefined) throw new Error(`no manifest entry for ${id}`);
  const outcome = importWorkbook(new Uint8Array(readFileSync(resolve(root, 'public/samples', entry.fileName))), entry.fileName);
  if (!outcome.ok) throw new Error(`${id} did not import`);
  return outcome.model;
}

describe('PR #56 review round 1, blocking 1: the sweep breaks where the Direction comparison does', () => {
  it('counts a drop of just over the tolerance, as `before - after > tolerance` does', () => {
    expect(1 - 0.999999 > EQUALITY_TOLERANCE).toBe(true);
    expect(findBreakingPairs([{ deal: 0, pay: 1 }, { deal: 1, pay: 0.999999 }])).toEqual([{ from: 0, to: 1 }]);
  });

  it('counts no pair for an equal pay, a drop within the tolerance, or a rise', () => {
    expect(
      findBreakingPairs([
        { deal: 0, pay: 5 },
        { deal: 1, pay: 5 },
        { deal: 2, pay: 4.9999995 },
        { deal: 3, pay: 6 },
      ]),
    ).toEqual([]);
  });
});

describe('PR #56 review round 1, should fix 1: the sweep grid is the shipped rule\'s own', () => {
  it('pins the planted rule\'s deal Probe_Range literally', () => {
    if (PLANTED_RULE.kind !== 'direction') throw new Error('the planted rule is not a Direction rule');
    expect(PLANTED_RULE.input.probe).toEqual({ min: 0, max: 200_000, resolution: 1 });
  });
});

describe('PR #56 review round 1, blocking 2 and 3, should fix 4: the planted facts as exact numbers', () => {
  const planted = 'planted-more-sales-less-pay' as const;
  const clean = 'planted-clean' as const;
  const ports = new Map<SampleId, InProcessEnginePort>();

  beforeAll(async () => {
    for (const id of [planted, clean]) ports.set(id, await createInProcessEnginePort(modelOf(id)));
  });
  afterAll(() => {
    for (const made of ports.values()) made.close();
  });

  async function statement(id: SampleId, amount: number | null): Promise<[unknown, unknown]> {
    const made = ports.get(id);
    if (made === undefined) throw new Error(`${id} was not loaded`);
    const ran = await made.port.run({
      inputs: amount === null ? [] : [{ sheet: 'Deals', address: 'B13', value: amount }],
      outputs: [
        { sheet: 'Statement', address: 'B8' },
        { sheet: 'Statement', address: 'C8' },
      ],
    });
    if (ran.kind !== 'outcome') throw new Error(`${id}: ${ran.kind}`);
    const [sales, pay] = ran.outcome.results;
    return [sales, pay];
  }
  const n = (value: number): { kind: 'value'; value: number } => ({ kind: 'value', value });

  it('loads R07 with sales 97,500 and pay 8,750.00 in both copies, with no assignment', async () => {
    expect(await statement(planted, null)).toEqual([n(97_500), n(8750)]);
    expect(await statement(clean, null)).toEqual([n(97_500), n(8750)]);
  });

  it('gives the exact R07 sales and pay at each deal of the facts, in both copies', async () => {
    expect(await statement(planted, 97_500)).toEqual([n(97_500), n(8750)]);
    expect(await statement(clean, 97_500)).toEqual([n(97_500), n(8750)]);
    expect(await statement(planted, 100_000)).toEqual([n(100_000), n(9000)]);
    expect(await statement(clean, 100_000)).toEqual([n(100_000), n(9000)]);
    expect(await statement(planted, 100_001)).toEqual([n(100_001), n(0.12)]);
    expect(await statement(clean, 100_001)).toEqual([n(100_001), n(9000.12)]);
    expect(await statement(planted, 102_500)).toEqual([n(102_500), n(300)]);
    expect(await statement(clean, 102_500)).toEqual([n(102_500), n(9300)]);
  });
});

describe('PR #56 review round 1, should fix 3 and 4: the three-tier table and the public plan', () => {
  for (const id of ['planted-more-sales-less-pay', 'planted-clean'] as const) {
    // The tier column, wherever a tier sits, so a fourth tier after a blank row fails and a note in
    // another column does not (PR #56 review round 2, should fix 1).
    it(`${id}: the Plan sheet heads its tier column "Tier" and lists exactly tiers 1, 2 and 3`, () => {
      const cells = modelOf(id).sheets.find((s) => s.name === 'Plan')?.cells ?? [];
      expect(cells.find((c) => c.address === 'A1')).toEqual({ address: 'A1', kind: 'constant', value: { type: 'text', value: 'Tier' } });
      const tierColumn = cells.filter((c) => /^A\d+$/.test(c.address) && c.address !== 'A1');
      expect(tierColumn.map((c) => [c.address, c.kind === 'constant' ? c.value : null])).toEqual([
        ['A2', { type: 'number', value: 1 }],
        ['A3', { type: 'number', value: 2 }],
        ['A4', { type: 'number', value: 3 }],
      ]);
    });
  }

  for (const id of ['commission-ai-built', 'commission-correct'] as const) {
    it(`${id} says in SOURCE_NOTES that it is built on a public commission plan (K1)`, () => {
      expect(SOURCE_NOTES[id]).toContain('Built on a public commission plan');
    });
  }
});
