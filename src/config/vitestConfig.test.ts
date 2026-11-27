import { describe, expect, it } from 'vitest';
import config from '../../vitest.config';

// Checkpoint 30 of the rules check: one full `npm test` failed with
// `HookTimeoutError: Hook timed out in 10000ms` in the beforeAll of
// src/rules/bundled/sampleFacts.test.ts, which runs a full check of each of the four bundled
// rules against its sample. That run was slow throughout: the two planted sweeps took about
// 138 s against about 64 s normally. Three reruns passed, and a full run with a 4 s hook limit
// passed too, so the timeout was not reproduced on demand. The config raised testTimeout to
// 60 s and left hooks at Vitest's 10 s default; hooks now get the same limit as tests.

describe('vitest.config.ts', () => {
  it('gives hooks the same time limit as tests', () => {
    expect(config.test?.testTimeout).toBe(60_000);
    expect(config.test?.hookTimeout).toBe(config.test?.testTimeout);
  });
});
