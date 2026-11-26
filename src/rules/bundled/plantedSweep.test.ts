// Task 27.2, planted copy (Requirement 18, criteria 16 to 18).
// Outside any Check, every member of the planted Direction rule's deal grid (min 0, max 200,000,
// resolution 1) runs through the Formula_Engine with the in-process port. The planted copy has
// exactly one adjacent Breaking_Pair, 100,000 and 100,001. The clean copy is swept in
// plantedSweepClean.test.ts, a separate file so Vitest runs the two sweeps in parallel.
//
// Limits: the port is the in-process fake worker over the real formula engine, so this shows the
// engine and the host, not a browser's Worker. This is a slow test (200,001 runs); its run time is
// reported by the test runner.
import { describe, expect, it } from 'vitest';
import { plantedSampleIds, sweepPlanted } from '../../testing/plantedSweep';
import { BUNDLED_RULES, DEAL_PROBE, PLANTED_RULE } from './bundledRules';

describe('Task 27.2, Requirement 18 criteria 16 to 18: the planted sweep, planted copy', () => {
  it('uses the bundled planted rule and the same grid for both copies', () => {
    expect(DEAL_PROBE).toEqual({ min: 0, max: 200_000, resolution: 1 });
    expect(plantedSampleIds()).toEqual(['planted-more-sales-less-pay', 'planted-clean']);
    for (const r of BUNDLED_RULES.filter((b) => b.spec.kind === 'direction')) {
      expect(r.spec).toBe(PLANTED_RULE);
    }
  });

  it('finds exactly one adjacent Breaking_Pair, 100,000 and 100,001, in the planted copy', async () => {
    expect(await sweepPlanted('planted-more-sales-less-pay')).toEqual([{ from: 100_000, to: 100_001 }]);
  }, 300_000);
});
