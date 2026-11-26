import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import { SAMPLE_WORKBOOKS } from '../../samples/manifest';
import {
  BASE_PROBE,
  BUNDLED_RULES,
  DEAL_PROBE,
  OFFSET_RULE,
  PLANTED_RULE,
  REFUND_PROBE,
} from './bundledRules';
import * as bundledRules from './bundledRules';
import { AI_BUILT_CELLS, CORRECT_CELLS, PENDING, PLANTED_CELLS } from './sampleAddresses';
import type { CellInput } from '../types';

const samplesDir: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../public/samples');

function allCells(): CellInput[] {
  return [AI_BUILT_CELLS, CORRECT_CELLS, PLANTED_CELLS].flatMap((group) => Object.values(group) as CellInput[]);
}

describe('bundled rule table', () => {
  it('has exactly four entries with the ids and expected statuses of the design', () => {
    expect(BUNDLED_RULES.map((e) => [e.sampleId, e.expectedStatus])).toEqual([
      ['commission-ai-built', 'broken'],
      ['commission-correct', 'holds'],
      ['planted-more-sales-less-pay', 'broken'],
      ['planted-clean', 'holds'],
    ]);
  });

  it('names only ids that the manifest lists (task 22.2)', () => {
    const manifestIds: string[] = SAMPLE_WORKBOOKS.map((s) => s.id);
    for (const entry of BUNDLED_RULES) expect(manifestIds).toContain(entry.sampleId);
  });

  it('no longer exports NEW_SAMPLE_IDS (task 22.2)', () => {
    expect('NEW_SAMPLE_IDS' in bundledRules).toBe(false);
  });

  it('gives the two planted entries the same RuleSpec value', () => {
    const [, , a, b] = BUNDLED_RULES;
    expect(a?.spec).toBe(PLANTED_RULE);
    expect(b?.spec).toBe(PLANTED_RULE);
    expect(a?.spec).toEqual(b?.spec);
  });

  it('gives the two commission entries the same two probe ranges', () => {
    for (const entry of BUNDLED_RULES.slice(0, 2)) {
      expect(entry.spec).toMatchObject({
        kind: 'unchanged',
        pattern: 'offsettingPair',
        base: { probe: BASE_PROBE },
        refundAmount: REFUND_PROBE,
      });
    }
    expect(OFFSET_RULE(AI_BUILT_CELLS)).toMatchObject({ base: { probe: BASE_PROBE } });
    expect(OFFSET_RULE(CORRECT_CELLS)).toMatchObject({ refundAmount: REFUND_PROBE });
  });

  it('binds the two commission entries to the same cells (Requirement 18, criterion 1)', () => {
    expect(OFFSET_RULE(AI_BUILT_CELLS)).toEqual(OFFSET_RULE(CORRECT_CELLS));
    expect(BUNDLED_RULES[0]?.spec).toEqual(BUNDLED_RULES[1]?.spec);
    expect(AI_BUILT_CELLS).toEqual({
      month1: { sheet: 'Tracker', address: 'B19' },
      month2: { sheet: 'Tracker', address: 'B20' },
      month3: { sheet: 'Tracker', address: 'B21' },
      pay: { sheet: 'Tracker', address: 'M21' },
    });
    expect(PLANTED_CELLS).toEqual({
      deal: { sheet: 'Deals', address: 'B13' },
      pay: { sheet: 'Statement', address: 'C8' },
    });
  });

  it('leaves no PENDING cell (task 22.2)', () => {
    for (const cell of allCells()) {
      expect(cell.sheet === PENDING.sheet || cell.address === PENDING.address).toBe(false);
    }
  });

  it('has a sample file for every entry', () => {
    for (const entry of BUNDLED_RULES) {
      const sample = SAMPLE_WORKBOOKS.find((s) => s.id === entry.sampleId);
      expect(sample, entry.sampleId).toBeDefined();
      expect(existsSync(resolve(samplesDir, sample?.fileName ?? 'missing'))).toBe(true);
    }
  });

  it('uses the probe ranges of the design', () => {
    expect(BASE_PROBE).toEqual({ min: 10_000_000, max: 20_000_000, resolution: 1_000_000 });
    expect(REFUND_PROBE).toEqual({ min: 5_000_000, max: 10_000_000, resolution: 1_000_000 });
    expect(DEAL_PROBE).toEqual({ min: 0, max: 200_000, resolution: 1 });
  });

  it('has no entry for commission-basic or findings-tour', () => {
    const ids: string[] = BUNDLED_RULES.map((e) => e.sampleId);
    expect(ids).not.toContain('commission-basic');
    expect(ids).not.toContain('findings-tour');
  });

  it('is plain data', () => {
    expect(isPlainData(BUNDLED_RULES)).toBe(true);
  });
});

describe('sample files hold the bound cells (task 22.2)', () => {
  // The part of a generated file as text: the packager writes stored (uncompressed) entries.
  const text = (file: string): string => readFileSync(resolve(samplesDir, file)).toString('latin1');

  it('writes the month inputs of the AI-built and correct sheets and leaves the AI formulas as written', () => {
    for (const file of ['commission-ai-built.xlsx', 'commission-correct.xlsx']) {
      const xml = text(file);
      expect(xml).toContain('<c r="B19"><v>10000000</v></c>');
      for (let row = 20; row <= 30; row++) expect(xml).toContain(`<c r="B${row}"><v>0</v></c>`);
      expect(xml).toContain('<f>SUM($K$19:K21)</f>');
    }
    expect(text('commission-ai-built.xlsx')).toContain('<f>B6/B5</f>');
    expect(text('commission-ai-built.xlsx')).toContain('<f>MAX(0,MIN(C21,$F$11)-MAX(C20,$E$11))</f>');
    expect(text('commission-correct.xlsx')).toContain('<c r="B7"><v>0.00067019</v></c>');
  });

  it('writes R07 as one deal in Deals!B13 and the pay formula in Statement!C8', () => {
    const clean = text('planted-clean.xlsx');
    const planted = text('planted-more-sales-less-pay.xlsx');
    for (const xml of [clean, planted]) {
      expect(xml).toContain('<c r="B13"><v>97500</v></c>');
      expect(xml).toContain('<c r="A13" t="inlineStr"><is><t>R07</t></is></c>');
    }
    expect(clean).toContain('Plan!$E$4+(B8-Plan!$B$4)*Plan!$D$4');
    expect(planted).not.toContain('Plan!$E$4+(B8');
    expect(planted).toContain('(B8-Plan!$B$4)*Plan!$D$4');
  });
});
