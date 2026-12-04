// Task 17.1 sample-sheet tests, the All_Clear part (Requirement 14, criterion 8; design "Sample-sheet
// tests"). A Check on `commission-correct` and on `planted-clean` with their bundled rules gives only
// Holds results, so the Overview shows the All_Clear_State. Reads the built files in `public/samples/`
// and runs spec 1's in-process engine. The verdicts are the owner's: a mismatch is reported, never
// edited into the test.
//
// Limits: the engine port is the in-process fake worker over the real formula engine, not a browser
// Worker. The test checks the `allClearProps` builder, not a rendered page.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importWorkbook } from '../../import/importWorkbook';
import { BUNDLED_RULES } from '../../rules/bundled/bundledRules';
import { buildCellIndex } from '../../rules/cellIndex';
import { checkRule } from '../../rules/check/checkRule';
import type { CheckDeps } from '../../rules/check/context';
import type { RuleEntry } from '../../rules/state/rulesState';
import { defaultCheckConfig } from '../../rules/types';
import type { Rule } from '../../rules/types';
import { testableCount } from '../../rules/view/testableCount';
import { SAMPLE_WORKBOOKS } from '../../samples/manifest';
import type { SampleId } from '../../samples/manifest';
import { createInProcessEnginePort } from '../../testing/inProcessEnginePort';
import type { InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { allClearProps } from './AllClear';

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

const ids: SampleId[] = ['commission-correct', 'planted-clean'];
const found = new Map<SampleId, { entries: RuleEntry[]; data: ReturnType<typeof allClearProps> }>();
const ports: InProcessEnginePort[] = [];

beforeAll(async () => {
  for (const id of ids) {
    const manifest = SAMPLE_WORKBOOKS.find((s) => s.id === id);
    if (manifest === undefined) throw new Error(`no manifest entry for ${id}`);
    const imported = importWorkbook(new Uint8Array(readFileSync(resolve(root, 'public/samples', manifest.fileName))), manifest.fileName);
    if (!imported.ok) throw new Error(`${manifest.fileName} did not import`);
    const model = imported.model;
    const made = await createInProcessEnginePort(model, { notices: imported.notices });
    ports.push(made);
    const index = buildCellIndex(model);
    const entries: RuleEntry[] = [];
    for (const bundled of BUNDLED_RULES.filter((b) => b.sampleId === id)) {
      const rule: Rule = { id: entries.length + 1, revision: 1, spec: bundled.spec };
      const deps: CheckDeps = {
        port: made.port,
        index,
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
      entries.push({ rule, result });
    }
    found.set(id, { entries, data: allClearProps(entries, testableCount(model, made.findings)) });
  }
}, 60_000);

afterAll(() => {
  for (const made of ports) made.close();
});

describe('the clean samples give the All_Clear_State (Requirement 14, criterion 8)', () => {
  for (const id of ids) {
    it(`${id}: at least one rule, every status Holds, and the All_Clear props exist`, () => {
      const got = found.get(id);
      expect(got).toBeDefined();
      const statuses = (got?.entries ?? []).map((e) => e.result?.status);
      expect(statuses.length).toBeGreaterThan(0);
      expect(statuses.every((s) => s === 'holds'), statuses.join(',')).toBe(true);
      expect(got?.data).not.toBeNull();
      expect(got?.data?.rules).toBe(statuses.length);
    });
  }
});
