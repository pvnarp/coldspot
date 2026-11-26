// Test support for the planted sweep (task 27.2): runs every member of the planted Direction rule's
// deal grid through the Formula_Engine with the in-process port, and returns each adjacent
// Breaking_Pair. A Breaking_Pair is two adjacent grid members where the deal goes up and the pay
// goes down by more than the equality tolerance. The oracle is written here, not in the rule code.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importWorkbook } from '../import/importWorkbook';
import type { WorkbookModel } from '../model/workbook';
import { BUNDLED_RULES, PLANTED_RULE } from '../rules/bundled/bundledRules';
import { EQUALITY_TOLERANCE } from '../rules/types';
import { SAMPLE_WORKBOOKS, type SampleId } from '../samples/manifest';
import { createInProcessEnginePort } from './inProcessEnginePort';

export interface BreakingPair {
  from: number;
  to: number;
}

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');

function modelOf(id: SampleId): WorkbookModel {
  const entry = SAMPLE_WORKBOOKS.find((s) => s.id === id);
  if (entry === undefined) throw new Error(`no manifest entry for ${id}`);
  const outcome = importWorkbook(
    new Uint8Array(readFileSync(resolve(root, 'public/samples', entry.fileName))),
    entry.fileName,
  );
  if (!outcome.ok) throw new Error(`${id} did not import`);
  return outcome.model;
}

export interface SweepPoint {
  deal: number;
  pay: number;
}

/** The adjacent Breaking_Pairs of a swept grid, in grid order. */
export function findBreakingPairs(points: SweepPoint[]): BreakingPair[] {
  const pairs: BreakingPair[] = [];
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const next = points[i];
    if (previous === undefined || next === undefined) continue;
    // The Direction comparison of the design: a fall is `before - after > tolerance` (PR #56 review
    // round 1, blocking 1). `after < before - tolerance` misses a fall such as 1 to 0.999999.
    if (previous.pay - next.pay > EQUALITY_TOLERANCE) pairs.push({ from: previous.deal, to: next.deal });
  }
  return pairs;
}

export async function sweepPlanted(id: SampleId): Promise<BreakingPair[]> {
  if (PLANTED_RULE.kind !== 'direction') throw new Error('internal: the planted rule is a Direction rule');
  const { input, watched } = PLANTED_RULE;
  // The shipped rule's own Probe_Range, not a separate constant (PR #56 review round 1, should fix 1).
  if (input.probe === undefined) throw new Error('internal: the planted rule has no deal Probe_Range');
  const { min, max, resolution } = input.probe;
  const made = await createInProcessEnginePort(modelOf(id));
  try {
    const points: SweepPoint[] = [];
    for (let deal = min; deal <= max; deal += resolution) {
      const result = await made.port.run({
        inputs: [{ sheet: input.cell.sheet, address: input.cell.address, value: deal }],
        outputs: [{ sheet: watched.sheet, address: watched.address }],
      });
      if (result.kind !== 'outcome') throw new Error(`${id}: deal ${String(deal)} gave ${result.kind}`);
      const cell = result.outcome.results[0];
      if (cell?.kind !== 'value' || typeof cell.value !== 'number') {
        throw new Error(`${id}: deal ${String(deal)} gave no number`);
      }
      points.push({ deal, pay: cell.value });
    }
    return findBreakingPairs(points);
  } finally {
    made.close();
  }
}

export function plantedSampleIds(): SampleId[] {
  return BUNDLED_RULES.filter((r) => r.spec.kind === 'direction').map((r) => r.sampleId);
}
