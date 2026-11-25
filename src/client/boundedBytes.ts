import { BYTES_TIMEOUT_MS } from '../import/constraints';
import type { ImportRejection } from '../model/rejections';
import type { SampleId } from '../samples/manifest';
import { pastLimit, systemTimer } from './channel';
import type { Timer } from './channel';

// Bounded read and fetch (design Decision 14). Turns a File or a bundled sample into bytes within
// 15 000 ms. Every call is a fresh attempt: its own timer, AbortController and `stopped` flag, so
// a retry carries nothing over (3.14). No error text from a read or a fetch is copied into the
// outcome: every failure maps to a fixed rejection.

export type BytesSource = { kind: 'file'; file: File } | { kind: 'sample'; id: SampleId };

export type BytesOutcome =
  | { status: 'bytes'; bytes: ArrayBuffer }
  | { status: 'stopped'; rejection: ImportRejection }
  | { status: 'failed'; rejection: ImportRejection };

export interface BoundedBytesDeps {
  fetchSample(id: SampleId, signal: AbortSignal): Promise<ArrayBuffer>;
  timer?: Timer;
}

const READ_TIMEOUT: ImportRejection = { code: 'read_timeout', step: 'reading the file', limitMs: 15000 };
const FETCH_TIMEOUT: ImportRejection = { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 };
const FETCH_FAILED: ImportRejection = { code: 'fetch_failed', step: 'fetching the sample' };
const UNREADABLE: ImportRejection = { code: 'unreadable' };

export function boundedBytes(source: BytesSource, deps: BoundedBytesDeps): Promise<BytesOutcome> {
  const timer = deps.timer ?? systemTimer;
  return new Promise<BytesOutcome>((resolve) => {
    const controller = new AbortController();
    let stopped = false;

    // The first outcome wins. Everything after it (late bytes, a late failure, the abort error
    // that follows an abort) sees `stopped` and is dropped without being stored.
    const settle = (outcome: BytesOutcome, abort: boolean): void => {
      if (stopped) return;
      stopped = true;
      timer.clear(handle);
      if (abort) controller.abort();
      resolve(outcome);
    };

    const isSample = source.kind === 'sample';
    const stop: BytesOutcome = { status: 'stopped', rejection: isSample ? FETCH_TIMEOUT : READ_TIMEOUT };
    // A timer fires at its time, so it is set one millisecond past the limit: a result at
    // 15 000 ms is kept and one at 15 001 ms is a stop (3.11, 3.12).
    const limitMs = BYTES_TIMEOUT_MS + 1;
    const startedAt = timer.now?.();
    const handle = timer.set(() => {
      settle(stop, isSample);
    }, limitMs);
    // A result read after the limit is a stop, even when it is handled before the overdue timer
    // (PR #34 review round 1, blocking 6).
    const late = (): boolean => pastLimit(timer, startedAt, { keptUpToMs: BYTES_TIMEOUT_MS });

    let pending: Promise<ArrayBuffer>;
    try {
      pending = source.kind === 'file' ? source.file.arrayBuffer() : deps.fetchSample(source.id, controller.signal);
    } catch {
      settle({ status: 'failed', rejection: isSample ? FETCH_FAILED : UNREADABLE }, isSample);
      return;
    }
    pending.then(
      (bytes) => {
        if (late()) settle(stop, isSample);
        else settle({ status: 'bytes', bytes }, false);
      },
      () => {
        if (late()) settle(stop, isSample);
        else settle({ status: 'failed', rejection: isSample ? FETCH_FAILED : UNREADABLE }, isSample);
      },
    );
  });
}
