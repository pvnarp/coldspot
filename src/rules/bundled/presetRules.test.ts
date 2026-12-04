// Requirement 39, criteria 2 to 4 (task 28.2): every sample opens with preset rules, and the Check
// result of each sample's presets is the expected one. Reads the real sample files and runs each
// preset through `checkRule` on the real formula engine (the in-process port).
//
// Limits: the port is the in-process fake worker over the real formula engine, not a browser's
// Worker. The browser side (Step 2 shows the rules, "Check rules" is enabled, no Check starts) is in
// `e2e-guided/samplePresets.spec.ts`.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { importWorkbook } from '../../import/importWorkbook';
import { SAMPLE_WORKBOOKS, type SampleId } from '../../samples/manifest';
import { createInProcessEnginePort } from '../../testing/inProcessEnginePort';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import { checkRule } from '../check/checkRule';
import type { CheckDeps } from '../check/context';
import { initialRulesState, rulesReducer } from '../state/rulesState';
import { defaultCheckConfig } from '../types';
import type { RuleResult, RuleStatus } from '../types';
import { PRESET_RULES } from './bundledRules';

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

// The result each sample's presets must give (Requirement 39, criterion 3), in rule order.
const EXPECTED: Readonly<Record<SampleId, readonly RuleStatus[]>> = {
  'commission-basic': ['holds'],
  'findings-tour': ['holds', 'cantTest'],
  'commission-ai-built': ['broken'],
  'commission-correct': ['holds'],
  'planted-more-sales-less-pay': ['broken'],
  'planted-clean': ['holds'],
};

async function checkAll(id: SampleId): Promise<{ results: RuleResult[]; ruleCount: number }> {
  const entry = SAMPLE_WORKBOOKS.find((s) => s.id === id);
  if (entry === undefined) throw new Error(`no manifest entry for ${id}`);
  const imported = importWorkbook(
    new Uint8Array(readFileSync(resolve(root, 'public/samples', entry.fileName))),
    entry.fileName,
  );
  if (!imported.ok) throw new Error(`${entry.fileName} did not import`);
  // The rules the store seeds when this sample loads, through the reducer the app uses.
  const seeded = rulesReducer(initialRulesState, { type: 'workbookChanged', key: imported.model, sampleId: id });
  const made = await createInProcessEnginePort(imported.model, { notices: imported.notices });
  try {
    const results: RuleResult[] = [];
    for (const { rule } of seeded.rules) {
      const bound = validateBinding(rule.spec, buildCellIndex(imported.model));
      expect(bound.ok ? 'ok' : bound.issues, `${id}: rule ${String(rule.id)} binds`).toBe('ok');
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
      if (typeof result === 'string') throw new Error(`${id}: the check gave ${result}`);
      results.push(result);
    }
    return { results, ruleCount: seeded.rules.length };
  } finally {
    made.close();
  }
}

describe('Requirement 39: every sample opens with preset rules', () => {
  it('has a preset for every sample in the manifest', () => {
    for (const sample of SAMPLE_WORKBOOKS) {
      expect(PRESET_RULES.some((p) => p.sampleId === sample.id), sample.id).toBe(true);
    }
  });

  for (const sample of SAMPLE_WORKBOOKS) {
    it(`${sample.id}: the rules are seeded and the Check gives ${EXPECTED[sample.id].join(', ')}`, async () => {
      const { results, ruleCount } = await checkAll(sample.id);
      expect(ruleCount).toBe(EXPECTED[sample.id].length);
      expect(results.map((r) => r.status)).toEqual(EXPECTED[sample.id]);
      if (EXPECTED[sample.id].every((s) => s === 'holds')) {
        for (const r of results) {
          expect(r.broken).toBeUndefined();
          expect(r.notRun).toBeUndefined();
        }
      }
    }, 120_000);
  }
});
