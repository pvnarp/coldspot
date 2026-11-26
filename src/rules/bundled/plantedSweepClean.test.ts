// Task 27.2, clean copy (Requirement 18, criteria 16 to 18).
// The same rule and Probe_Range as the planted copy (see plantedSweep.test.ts), swept in its own
// file so Vitest runs the two sweeps in parallel. The clean copy has no Breaking_Pair.
//
// Limits: the port is the in-process fake worker over the real formula engine, not a browser's
// Worker. This is a slow test (200,001 runs); its run time is reported by the test runner.
import { describe, expect, it } from 'vitest';
import { sweepPlanted } from '../../testing/plantedSweep';

describe('Task 27.2, Requirement 18 criteria 16 to 18: the planted sweep, clean copy', () => {
  it('finds no Breaking_Pair in the clean copy', async () => {
    expect(await sweepPlanted('planted-clean')).toEqual([]);
  }, 300_000);
});
