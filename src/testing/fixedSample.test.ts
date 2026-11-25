import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FLOOR_SEED, runFixedSample } from './fixedSample';

// PR #31 review round 1, should fix 3: the coverage floors of task 18.3 ran their checks over a
// fixed-seed sample in a plain loop, so a failure found there was not shrunk. The helper runs the
// same checks through fast-check with a fixed seed.

describe('runFixedSample', () => {
  it('runs the check once for each case, the same cases on every call', () => {
    const first: number[] = [];
    const second: number[] = [];
    runFixedSample(fc.integer(), 50, (n) => {
      first.push(n);
    });
    runFixedSample(fc.integer(), 50, (n) => {
      second.push(n);
    });
    expect(first).toHaveLength(50);
    expect(second).toEqual(first);
  });

  it('reports a failing case shrunk to the smallest counterexample', () => {
    let message = '';
    try {
      runFixedSample(fc.integer({ min: 0, max: 1000 }), 200, (n) => {
        if (n >= 10) throw new Error('too big');
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('Counterexample: [10]');
    expect(message).toContain(`seed: ${FLOOR_SEED}`);
  });
});
