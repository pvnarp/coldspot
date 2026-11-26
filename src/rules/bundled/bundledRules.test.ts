import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import {
  BASE_PROBE,
  BUNDLED_RULES,
  DEAL_PROBE,
  NEW_SAMPLE_IDS,
  OFFSET_RULE,
  PLANTED_RULE,
  REFUND_PROBE,
} from './bundledRules';
import { AI_BUILT_CELLS, CORRECT_CELLS } from './sampleAddresses';

describe('bundled rule table', () => {
  it('has exactly four entries with the ids and expected statuses of the design', () => {
    expect(BUNDLED_RULES.map((e) => [e.sampleId, e.expectedStatus])).toEqual([
      ['commission-ai-built', 'broken'],
      ['commission-correct', 'holds'],
      ['planted-more-sales-less-pay', 'broken'],
      ['planted-clean', 'holds'],
    ]);
  });

  it('lists the four new ids in NEW_SAMPLE_IDS', () => {
    expect([...NEW_SAMPLE_IDS]).toEqual(BUNDLED_RULES.map((e) => e.sampleId));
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
