// Test support for the planted sweep (task 27.2): runs every member of the planted Direction rule's
// deal grid through the Formula_Engine with the in-process port, and returns each adjacent
// Breaking_Pair. A Breaking_Pair is two adjacent grid members where the deal goes up and the pay
// goes down by more than the equality tolerance. The oracle is written here, not in the rule code.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importWorkbook } from '../import/importWorkbook';
import type { WorkbookModel } from '../model/workbook';
import { BUNDLED_RULES, DEAL_PROBE, PLANTED_RULE } from '../rules/bundled/bundledRules';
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

export async function sweepPlanted(id: SampleId): Promise<BreakingPair[]> {
  if (PLANTED_RULE.kind !== 'direction') throw new Error('internal: the planted rule is a Direction rule');
  const { input, watched } = PLANTED_RULE;
  const made = await createInProcessEnginePort(modelOf(id));
  try {
    const pairs: BreakingPair[] = [];
    let previous: { deal: number; pay: number } | undefined;
    for (let deal = DEAL_PROBE.min; deal <= DEAL_PROBE.max; deal += DEAL_PROBE.resolution) {
      const result = await made.port.run({
        inputs: [{ sheet: input.cell.sheet, address: input.cell.address, value: deal }],
        outputs: [{ sheet: watched.sheet, address: watched.address }],
      });
      if (result.kind !== 'outcome') throw new Error(`${id}: deal ${String(deal)} gave ${result.kind}`);
      const cell = result.outcome.results[0];
      if (cell?.kind !== 'value' || typeof cell.value !== 'number') {
        throw new Error(`${id}: deal ${String(deal)} gave no number`);
      }
      if (previous !== undefined && cell.value < previous.pay - EQUALITY_TOLERANCE) {
        pairs.push({ from: previous.deal, to: deal });
      }
      previous = { deal, pay: cell.value };
    }
    return pairs;
  } finally {
    made.close();
  }
}

export function plantedSampleIds(): SampleId[] {
  return BUNDLED_RULES.filter((r) => r.spec.kind === 'direction').map((r) => r.sampleId);
}
