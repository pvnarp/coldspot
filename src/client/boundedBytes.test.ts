import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { boundedBytes } from './boundedBytes';
import type { BoundedBytesDeps, BytesOutcome } from './boundedBytes';

const MARKER = 'MARKER-bounded-bytes-5521';

function buffer(size: number): ArrayBuffer {
  return new ArrayBuffer(size);
}

// A fake File whose read finishes after `afterMs` (never when undefined), or fails.
function fakeFile(afterMs: number | undefined, bytes: ArrayBuffer, fail = false): { file: File; reads: () => number } {
  let reads = 0;
  const file = {
    name: MARKER + '.xlsx',
    size: bytes.byteLength,
    arrayBuffer: (): Promise<ArrayBuffer> => {
      reads += 1;
      return new Promise<ArrayBuffer>((resolve, reject) => {
        if (afterMs === undefined) return;
        setTimeout(() => {
          if (fail) reject(new Error(MARKER));
          else resolve(bytes);
        }, afterMs);
      });
    },
  } as unknown as File;
  return { file, reads: () => reads };
}

interface FakeFetch {
  deps: BoundedBytesDeps;
  signals: AbortSignal[];
}

// A fake sample fetch that finishes (or fails) after `afterMs`, never when undefined.
function fakeFetch(afterMs: number | undefined, bytes: ArrayBuffer, fail = false): FakeFetch {
  const signals: AbortSignal[] = [];
  return {
    signals,
    deps: {
      fetchSample: (_id, signal): Promise<ArrayBuffer> => {
        signals.push(signal);
        return new Promise<ArrayBuffer>((resolve, reject) => {
          if (afterMs === undefined) return;
          setTimeout(() => {
            if (fail) reject(new Error(MARKER));
            else resolve(bytes);
          }, afterMs);
        });
      },
    },
  };
}

const NO_FETCH: BoundedBytesDeps = {
  fetchSample: (): Promise<ArrayBuffer> => Promise.reject(new Error('unused')),
};

// Runs one attempt and advances the fake clock to `atMs`, then reports what settled.
async function settledBy(promise: Promise<BytesOutcome>, atMs: number): Promise<BytesOutcome | undefined> {
  let result: BytesOutcome | undefined;
  void promise.then((outcome) => {
    result = outcome;
  });
  await vi.advanceTimersByTimeAsync(atMs);
  return result;
}

describe('boundedBytes', () => {
  let spies: MockInstance[];

  beforeEach(() => {
    vi.useFakeTimers();
    spies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('a File read', () => {
    it('keeps bytes that arrive at 14 999 ms', async () => {
      const bytes = buffer(8);
      const { file } = fakeFile(14999, bytes);
      expect(await settledBy(boundedBytes({ kind: 'file', file }, NO_FETCH), 14999)).toEqual({ status: 'bytes', bytes });
    });

    it('keeps bytes that arrive at 15 000 ms', async () => {
      const bytes = buffer(8);
      const { file } = fakeFile(15000, bytes);
      const outcome = await settledBy(boundedBytes({ kind: 'file', file }, NO_FETCH), 15000);
      expect(outcome).toEqual({ status: 'bytes', bytes });
    });

    it('stops at 15 001 ms with read_timeout', async () => {
      const { file } = fakeFile(15001, buffer(8));
      const outcome = await settledBy(boundedBytes({ kind: 'file', file }, NO_FETCH), 15001);
      expect(outcome).toEqual({
        status: 'stopped',
        rejection: { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
      });
    });

    it('is still waiting before the limit when the read never finishes, then stops', async () => {
      const { file } = fakeFile(undefined, buffer(8));
      const promise = boundedBytes({ kind: 'file', file }, NO_FETCH);
      expect(await settledBy(promise, 15000)).toBeUndefined();
      expect(await settledBy(promise, 1)).toEqual({
        status: 'stopped',
        rejection: { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
      });
    });

    it('turns a rejected read into unreadable and never copies its text', async () => {
      const { file } = fakeFile(10, buffer(8), true);
      const outcome = await settledBy(boundedBytes({ kind: 'file', file }, NO_FETCH), 10);
      expect(outcome).toEqual({ status: 'failed', rejection: { code: 'unreadable' } });
      expect(JSON.stringify(outcome)).not.toContain(MARKER);
    });

    it('turns a read that throws at once into unreadable', async () => {
      const file = {
        arrayBuffer: (): Promise<ArrayBuffer> => {
          throw new Error(MARKER);
        },
      } as unknown as File;
      const outcome = await settledBy(boundedBytes({ kind: 'file', file }, NO_FETCH), 0);
      expect(outcome).toEqual({ status: 'failed', rejection: { code: 'unreadable' } });
      expect(JSON.stringify(outcome)).not.toContain(MARKER);
    });

    it('discards a late result after a stop, and a second open starts fresh', async () => {
      const late = buffer(4);
      const first = fakeFile(20000, late);
      const stopped = await settledBy(boundedBytes({ kind: 'file', file: first.file }, NO_FETCH), 15001);
      expect(stopped?.status).toBe('stopped');

      const fresh = buffer(16);
      const second = fakeFile(14999, fresh);
      const secondPromise = boundedBytes({ kind: 'file', file: second.file }, NO_FETCH);
      // The first read finishes at 20 000 ms, in the middle of the second attempt. It must not
      // change anything: the second attempt gets its own bytes at its own 14 999 ms.
      expect(await settledBy(secondPromise, 14999)).toEqual({ status: 'bytes', bytes: fresh });
      expect(second.reads()).toBe(1);
      await vi.advanceTimersByTimeAsync(10000);
    });

    it('a second attempt gets its own full 15 000 ms after a stop', async () => {
      const first = fakeFile(undefined, buffer(1));
      await settledBy(boundedBytes({ kind: 'file', file: first.file }, NO_FETCH), 15001);
      const bytes = buffer(2);
      const second = fakeFile(15000, bytes);
      expect(await settledBy(boundedBytes({ kind: 'file', file: second.file }, NO_FETCH), 15000)).toEqual({
        status: 'bytes',
        bytes,
      });
    });
  });

  describe('a sample fetch', () => {
    it('keeps bytes at 14 999 ms and at 15 000 ms and does not abort', async () => {
      for (const at of [14999, 15000]) {
        const bytes = buffer(8);
        const { deps, signals } = fakeFetch(at, bytes);
        expect(await settledBy(boundedBytes({ kind: 'sample', id: 'commission-basic' }, deps), at)).toEqual({
          status: 'bytes',
          bytes,
        });
        expect(signals[0]?.aborted).toBe(false);
      }
    });

    it('stops at 15 001 ms with fetch_timeout and aborts the fetch', async () => {
      const { deps, signals } = fakeFetch(15001, buffer(8));
      const outcome = await settledBy(boundedBytes({ kind: 'sample', id: 'commission-basic' }, deps), 15001);
      expect(outcome).toEqual({
        status: 'stopped',
        rejection: { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 },
      });
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
    });

    it('stops a fetch that never finishes', async () => {
      const { deps } = fakeFetch(undefined, buffer(8));
      const promise = boundedBytes({ kind: 'sample', id: 'findings-tour' }, deps);
      expect(await settledBy(promise, 15000)).toBeUndefined();
      expect((await settledBy(promise, 1))?.status).toBe('stopped');
    });

    it('turns a failed fetch into fetch_failed, aborts, and never copies its text', async () => {
      const { deps, signals } = fakeFetch(100, buffer(8), true);
      const outcome = await settledBy(boundedBytes({ kind: 'sample', id: 'commission-basic' }, deps), 100);
      expect(outcome).toEqual({
        status: 'failed',
        rejection: { code: 'fetch_failed', step: 'fetching the sample' },
      });
      expect(JSON.stringify(outcome)).not.toContain(MARKER);
      expect(signals[0]?.aborted).toBe(true);
    });

    it('ignores an abort error that arrives after a stop', async () => {
      let reject: ((error: Error) => void) | undefined;
      const deps: BoundedBytesDeps = {
        fetchSample: (_id, signal): Promise<ArrayBuffer> =>
          new Promise<ArrayBuffer>((_resolve, rej) => {
            reject = rej;
            signal.addEventListener('abort', () => {
              rej(new Error(MARKER));
            });
          }),
      };
      const outcome = await settledBy(boundedBytes({ kind: 'sample', id: 'commission-basic' }, deps), 15001);
      expect(outcome?.status).toBe('stopped');
      reject?.(new Error(MARKER));
      await vi.advanceTimersByTimeAsync(10);
      expect(JSON.stringify(outcome)).not.toContain(MARKER);
    });

    it('a late result of a stopped fetch is discarded, and a second open fetches again', async () => {
      const first = fakeFetch(16000, buffer(4));
      const stopped = await settledBy(boundedBytes({ kind: 'sample', id: 'commission-basic' }, first.deps), 15001);
      expect(stopped?.status).toBe('stopped');

      const fresh = buffer(32);
      const second = fakeFetch(500, fresh);
      const outcome = await settledBy(boundedBytes({ kind: 'sample', id: 'commission-basic' }, second.deps), 500);
      expect(outcome).toEqual({ status: 'bytes', bytes: fresh });
      expect(second.signals[0]).not.toBe(first.signals[0]);
      expect(second.signals[0]?.aborted).toBe(false);
    });
  });

  it('writes nothing to the console', async () => {
    const { file } = fakeFile(undefined, buffer(1));
    await settledBy(boundedBytes({ kind: 'file', file }, NO_FETCH), 15001);
    const failing = fakeFetch(1, buffer(1), true);
    await settledBy(boundedBytes({ kind: 'sample', id: 'commission-basic' }, failing.deps), 1);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
