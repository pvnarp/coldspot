import fc from 'fast-check';

// Durations for Property 32 (import timeout), all in whole milliseconds on a fake clock.
// - workerMs: how long the Import_Worker takes from the post of the bytes to its answer.
// - readMs: how long the read or fetch took before the bytes were in hand (up to 15 000 ms, 3.14).
// - engineLoadMs: how long the engine load takes after a successful import (any value).
// The three are independent of each other.

export interface ImportDuration {
  workerMs: number;
  readMs: number;
  engineLoadMs: number;
}

export const IMPORT_LIMIT_MS = 30000;
export const READ_LIMIT_MS = 15000;

const arbWorkerMs: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(1, 2, 29998, 29999, 30000, 30001, 30002, 45000, 90000),
  fc.integer({ min: 29900, max: 30100 }),
  fc.integer({ min: 1, max: 90000 }),
);

const arbReadMs: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 1, 14999, 15000),
  fc.integer({ min: 0, max: READ_LIMIT_MS }),
);

export const arbImportDuration: fc.Arbitrary<ImportDuration> = fc.record({
  workerMs: arbWorkerMs,
  readMs: arbReadMs,
  engineLoadMs: fc.integer({ min: 0, max: 60000 }),
});

// Fixed cases, so coverage does not depend on the random seed (task 18.3). Both sides of 30 000 ms,
// each paired with the extreme read times and a long engine load.
export const IMPORT_DURATION_EXAMPLES: ImportDuration[] = [29999, 30000, 30001, 1, 90000].flatMap((workerMs) =>
  [0, 14999, 15000].map((readMs) => ({ workerMs, readMs, engineLoadMs: workerMs === 30000 ? 60000 : 0 })),
);
