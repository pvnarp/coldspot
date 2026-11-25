import fc from 'fast-check';

// Cases for Property 35 (bounded read and fetch), all in whole milliseconds on a fake clock.
// One case is a first attempt and a second open after it. Each attempt reads a File or fetches a
// bundled sample, and its source behaves in one way:
// - ok: the bytes arrive at `atMs` after the attempt starts (a late result when above 15 000 ms);
// - never: nothing ever arrives;
// - fail: the source fails at `atMs` (a network error, a non-success status, or a missing bundled
//   file; a File read that fails is the same shape).
// `gapMs` is the time between the end of the first attempt and the second open.

export const BYTES_LIMIT_MS = 15000;

export type FailKind = 'network' | 'status' | 'missing';

export type SourceBehaviour =
  | { readonly type: 'ok'; readonly atMs: number }
  | { readonly type: 'never' }
  | { readonly type: 'fail'; readonly atMs: number; readonly how: FailKind };

export interface BytesDuration {
  readonly kind: 'file' | 'sample';
  readonly first: SourceBehaviour;
  readonly gapMs: number;
  readonly second: SourceBehaviour;
}

const arbAtMs: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 1, 14998, 14999, 15000, 15001, 15002, 20000, 45000, 60000),
  fc.integer({ min: 14900, max: 15100 }),
  fc.integer({ min: 0, max: 60000 }),
);

const arbFailKind: fc.Arbitrary<FailKind> = fc.constantFrom('network', 'status', 'missing');

export const arbSourceBehaviour: fc.Arbitrary<SourceBehaviour> = fc.oneof(
  arbAtMs.map((atMs): SourceBehaviour => ({ type: 'ok', atMs })),
  fc.constant<SourceBehaviour>({ type: 'never' }),
  fc.tuple(arbAtMs, arbFailKind).map(([atMs, how]): SourceBehaviour => ({ type: 'fail', atMs, how })),
);

export const arbBytesDuration: fc.Arbitrary<BytesDuration> = fc.record({
  kind: fc.constantFrom<'file' | 'sample'>('file', 'sample'),
  first: arbSourceBehaviour,
  gapMs: fc.oneof(fc.constantFrom(0, 1, 100, 5000, 30000, 60000), fc.integer({ min: 0, max: 60000 })),
  second: arbSourceBehaviour,
});

// Fixed cases, so coverage does not depend on the random seed (task 18.3). Both sides of 15 000 ms
// for a result and for a failure, a source that never finishes, and late results that land before,
// during and after the second attempt.
const FIXED_FIRST: SourceBehaviour[] = [
  { type: 'ok', atMs: 0 },
  { type: 'ok', atMs: 14999 },
  { type: 'ok', atMs: 15000 },
  { type: 'ok', atMs: 15001 },
  { type: 'ok', atMs: 15002 },
  { type: 'ok', atMs: 60000 },
  { type: 'never' },
  { type: 'fail', atMs: 0, how: 'network' },
  { type: 'fail', atMs: 14999, how: 'status' },
  { type: 'fail', atMs: 15000, how: 'missing' },
  { type: 'fail', atMs: 15001, how: 'network' },
  { type: 'fail', atMs: 45000, how: 'status' },
];

const FIXED_SECOND: SourceBehaviour[] = [
  { type: 'ok', atMs: 15000 },
  { type: 'ok', atMs: 15001 },
  { type: 'never' },
  { type: 'fail', atMs: 100, how: 'missing' },
];

export const BYTES_DURATION_EXAMPLES: BytesDuration[] = (['file', 'sample'] as const).flatMap((kind) =>
  FIXED_FIRST.flatMap((first, index) =>
    [0, 30000].map((gapMs, g): BytesDuration => ({
      kind,
      first,
      gapMs,
      second: FIXED_SECOND[(index + g) % FIXED_SECOND.length] ?? { type: 'never' },
    })),
  ),
);
