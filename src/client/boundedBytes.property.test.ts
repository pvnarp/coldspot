import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { ImportRejection } from '../model/rejections';
import {
  arbBytesDuration,
  BYTES_DURATION_EXAMPLES,
  BYTES_LIMIT_MS,
} from '../testing/arbBytesDuration';
import type { BytesDuration, SourceBehaviour } from '../testing/arbBytesDuration';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { fetchSample } from '../net/fetchSample';
import type { WorkbookModel } from '../model/workbook';
import { boundedBytes } from './boundedBytes';
import type { BytesOutcome } from './boundedBytes';
import type { WorkerHandlers, WorkerLike } from './channel';
import { EngineClient } from './EngineClient';
import { ImportClient } from './ImportClient';
import { WorkbookService } from './WorkbookService';

// Property 35: a read or fetch is stopped exactly when it takes longer than 15 000 ms or fails, and
// a late result is discarded. This file runs through Vitest in the container (the session is
// headless); it is not a run in the Kiro IDE. Limits: a fake File, a fake fetch and a fake clock
// prove the module's timing and discard logic, not how a browser schedules a real read or fetch.
// "No Import_Worker, no engine load, and the loaded workbook kept" is checked through one
// WorkbookService with a counting Import_Worker constructor, a counting engine worker and a
// workbook loaded before the attempts; a sample is fetched by the real fetchSample over a stubbed
// fetch, so a network error, an error status and a missing file are three different responses
// (PR #34 review round 1, should fix 3; the earlier version counted its own outcomes).

const MARKER = 'MARKER-bounded-bytes-property-9137';

interface Attempt {
  readonly outcome: BytesOutcome;
  readonly buffer: ArrayBuffer;
  readonly signal: AbortSignal | undefined;
  readonly starts: number;
}

const READ_TIMEOUT: ImportRejection = { code: 'read_timeout', step: 'reading the file', limitMs: 15000 };
const FETCH_TIMEOUT: ImportRejection = { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 };
const FETCH_FAILED: ImportRejection = { code: 'fetch_failed', step: 'fetching the sample' };
const UNREADABLE: ImportRejection = { code: 'unreadable' };

// The time after the start at which the attempt must settle, by the rule of the task.
function settleAt(behaviour: SourceBehaviour): number {
  if (behaviour.type !== 'never' && behaviour.atMs <= BYTES_LIMIT_MS) return behaviour.atMs;
  return BYTES_LIMIT_MS + 1;
}

function expectedOutcome(kind: 'file' | 'sample', behaviour: SourceBehaviour, buffer: ArrayBuffer): BytesOutcome {
  if (behaviour.type === 'ok' && behaviour.atMs <= BYTES_LIMIT_MS) return { status: 'bytes', bytes: buffer };
  if (behaviour.type === 'fail' && behaviour.atMs <= BYTES_LIMIT_MS) {
    return { status: 'failed', rejection: kind === 'file' ? UNREADABLE : FETCH_FAILED };
  }
  return { status: 'stopped', rejection: kind === 'file' ? READ_TIMEOUT : FETCH_TIMEOUT };
}

// Starts one attempt at the current fake time and advances the clock to its settle time, checking
// that it is still waiting one millisecond before and finished at that time.
async function runAttempt(kind: 'file' | 'sample', behaviour: SourceBehaviour, size: number): Promise<Attempt> {
  const buffer = new ArrayBuffer(size);
  let starts = 0;
  let signal: AbortSignal | undefined;

  const source = (): Promise<ArrayBuffer> => {
    starts += 1;
    return new Promise<ArrayBuffer>((resolve, reject) => {
      if (behaviour.type === 'never') return;
      setTimeout(() => {
        if (behaviour.type === 'ok') resolve(buffer);
        else reject(new Error(MARKER + ' ' + behaviour.how));
      }, behaviour.atMs);
    });
  };

  const file = { name: MARKER + '.xlsx', size, arrayBuffer: source } as unknown as File;
  const promise = boundedBytes(
    kind === 'file' ? { kind: 'file', file } : { kind: 'sample', id: 'commission-basic' },
    {
      fetchSample: (_id, abortSignal): Promise<ArrayBuffer> => {
        signal = abortSignal;
        return source();
      },
    },
  );

  let outcome: BytesOutcome | undefined;
  void promise.then((value) => {
    outcome = value;
  });

  const at = settleAt(behaviour);
  if (at > 0) {
    await vi.advanceTimersByTimeAsync(at - 1);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
  } else {
    await vi.advanceTimersByTimeAsync(0);
  }
  if (outcome === undefined) throw new Error('the attempt did not settle at its time');

  expect(outcome).toEqual(expectedOutcome(kind, behaviour, buffer));
  if (outcome.status === 'bytes') expect(outcome.bytes).toBe(buffer);
  if (kind === 'sample') {
    expect(signal).toBeDefined();
    // The fetch is aborted on a stop and on a failure, and left running when its bytes were kept.
    expect(signal?.aborted).toBe(outcome.status !== 'bytes');
  }
  return { outcome, buffer, signal, starts };
}

async function play(duration: BytesDuration): Promise<void> {
  const first = await runAttempt(duration.kind, duration.first, 3);
  const firstSnapshot = JSON.stringify(first.outcome);

  // The second open comes after the first attempt ended. A late result of the first attempt may
  // land before, during or after it.
  await vi.advanceTimersByTimeAsync(duration.gapMs);
  const second = await runAttempt(duration.kind, duration.second, 5);

  // Each attempt read or fetched exactly once, with its own AbortController for a fetch.
  expect(first.starts).toBe(1);
  expect(second.starts).toBe(1);
  if (duration.kind === 'sample') expect(second.signal).not.toBe(first.signal);

  // Let every late result arrive, then check that nothing changed and nothing is left running.
  await vi.advanceTimersByTimeAsync(200000);
  expect(JSON.stringify(first.outcome)).toBe(firstSnapshot);
  expect(vi.getTimerCount()).toBe(0);
  for (const attempt of [first, second]) {
    if (attempt.outcome.status !== 'bytes') expect('bytes' in attempt.outcome).toBe(false);
  }

  // No error text of the source or the file name appears anywhere in the results.
  expect(JSON.stringify([first.outcome, second.outcome])).not.toContain(MARKER);
}

// An Import_Worker that answers at once with a workbook named after its own number, so each kept
// attempt is seen as a new workbook.
class CountedImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  private readonly fileName: string;
  constructor(fileName: string) {
    this.fileName = fileName;
  }
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    const model: WorkbookModel = { fileName: this.fileName, date1904: false, sheets: [{ name: 'S', visibility: 'visible', cells: [] }], names: [], externalLinks: [] };
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model, notices: [] }));
  }
  terminate(): void {
    // Nothing runs.
  }
}

// What the stubbed fetch does for one behaviour: three different failures, each with no marker
// reaching the page.
function stubFetch(behaviour: SourceBehaviour, buffer: ArrayBuffer): void {
  vi.stubGlobal('fetch', (): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (behaviour.type === 'never') return;
      setTimeout(() => {
        if (behaviour.type === 'ok') resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(buffer) });
        else if (behaviour.how === 'network') reject(new TypeError(MARKER + ' network'));
        else resolve({ ok: false, status: behaviour.how === 'missing' ? 404 : 500, arrayBuffer: () => Promise.reject(new Error(MARKER)) });
      }, behaviour.atMs);
    }),
  );
}

function logFor(outcome: BytesOutcome): unknown[][] {
  if (outcome.status === 'bytes' || outcome.rejection.code === 'unreadable') return [];
  return [[{ category: 'import', code: outcome.rejection.code }]];
}

async function playService(duration: BytesDuration): Promise<void> {
  const errorSpy = consoleSpies[CONSOLE_WRITERS.indexOf('error')];
  let importWorkers = 0;
  const importer = new ImportClient({
    createWorker: (): WorkerLike => {
      importWorkers += 1;
      return new CountedImportWorker(`book-${importWorkers}.xlsx`);
    },
  });
  const engineWorker = new FakeWorker();
  const engine = new EngineClient({ createWorker: () => engineWorker });
  const engineLoads = (): number => engineWorker.received.filter((m) => (m as { type: string }).type === 'load').length;
  const service = new WorkbookService({ engine, importer, readBytes: (source) => boundedBytes(source, { fetchSample }) });

  // A workbook loaded before the attempts.
  const loadedFile = { name: 'a.xlsx', size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
  await service.open({ kind: 'files', files: [loadedFile] });
  expect(service.state.current?.summary.fileName).toBe('book-1.xlsx');

  for (const [index, behaviour] of [duration.first, duration.second].entries()) {
    const buffer = new ArrayBuffer(3 + index);
    const workersBefore = importWorkers;
    const loadsBefore = engineLoads();
    const before = service.state.current;
    const file = {
      name: `${MARKER}.xlsx`,
      size: 8,
      arrayBuffer: (): Promise<ArrayBuffer> =>
        new Promise((resolve, reject) => {
          if (behaviour.type === 'never') return;
          setTimeout(() => {
            if (behaviour.type === 'ok') resolve(buffer);
            else reject(new Error(MARKER + ' ' + behaviour.how));
          }, behaviour.atMs);
        }),
    } as unknown as File;
    stubFetch(behaviour, buffer);
    const expected = expectedOutcome(duration.kind, behaviour, buffer);
    const opened = service.open(duration.kind === 'file' ? { kind: 'files', files: [file] } : { kind: 'sample', id: 'commission-basic' });
    const at = settleAt(behaviour);
    if (at > 0) {
      await vi.advanceTimersByTimeAsync(at - 1);
      expect(service.loading).toBe(true);
      expect(importWorkers).toBe(workersBefore);
    }
    await vi.advanceTimersByTimeAsync(at > 0 ? 1 : 0);
    // The import and the engine load run without the clock moving.
    for (let pass = 0; pass < 20 && service.loading; pass += 1) await vi.advanceTimersByTimeAsync(0);
    expect(service.loading).toBe(false);
    await opened;

    if (expected.status === 'bytes') {
      expect(importWorkers).toBe(workersBefore + 1);
      expect(engineLoads()).toBe(loadsBefore + 1);
      expect(service.state.current?.summary.fileName).toBe(`book-${importWorkers}.xlsx`);
      expect(service.state.rejection).toBeNull();
    } else {
      // A stop or a failure makes no Import_Worker, loads nothing and keeps the workbook.
      expect(importWorkers).toBe(workersBefore);
      expect(engineLoads()).toBe(loadsBefore);
      expect(service.state.current).toBe(before);
      expect(service.state.rejection).toEqual(expected.rejection);
    }
    expect(errorSpy?.mock.calls).toEqual(logFor(expected));
    errorSpy?.mockClear();
    await vi.advanceTimersByTimeAsync(duration.gapMs);
  }

  // Late results reach no Import_Worker and change nothing.
  const settled = service.state;
  const workers = importWorkers;
  const loads = engineLoads();
  await vi.advanceTimersByTimeAsync(200000);
  expect(importWorkers).toBe(workers);
  expect(engineLoads()).toBe(loads);
  expect(service.state).toBe(settled);
  expect(errorSpy?.mock.calls).toEqual([]);
  expect(JSON.stringify(service.state)).not.toContain(MARKER);
  vi.unstubAllGlobals();
}

let consoleSpies: MockInstance[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  consoleSpies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  vi.useRealTimers();
});

const TITLE =
  'Property 35: A read or fetch is stopped exactly when it takes longer than 15 seconds or fails, and a late result is discarded';

describe(TITLE, () => {
  it('Feature: workbook-import-formula-runner, ' + TITLE, async () => {
    await fc.assert(
      fc.asyncProperty(arbBytesDuration, async (duration) => {
        // A property run shares one fake clock, so it must start from an empty timer queue.
        vi.clearAllTimers();
        await play(duration);
        vi.clearAllTimers();
        await playService(duration);
      }),
      { numRuns: 150, examples: BYTES_DURATION_EXAMPLES.map((example) => [example] as [BytesDuration]) },
    );
  });

  it('the fixed examples cover both sides of 15 000 ms for results and failures, whatever the seed', () => {
    const firsts = BYTES_DURATION_EXAMPLES.map((example) => example.first);
    const has = (predicate: (behaviour: SourceBehaviour) => boolean): boolean => firsts.some(predicate);
    for (const atMs of [14999, 15000, 15001]) {
      expect(has((b) => b.type === 'ok' && b.atMs === atMs)).toBe(true);
      expect(has((b) => b.type === 'fail' && b.atMs === atMs)).toBe(true);
    }
    expect(has((b) => b.type === 'never')).toBe(true);
    expect(has((b) => b.type === 'ok' && b.atMs > 15001)).toBe(true);
    expect(BYTES_DURATION_EXAMPLES.some((example) => example.kind === 'file')).toBe(true);
    expect(BYTES_DURATION_EXAMPLES.some((example) => example.kind === 'sample')).toBe(true);
    // A late first result that lands after the second open has started (gap 0).
    expect(BYTES_DURATION_EXAMPLES.some((e) => e.gapMs === 0 && e.first.type === 'ok' && e.first.atMs > 15001)).toBe(true);
    expect(new Set(BYTES_DURATION_EXAMPLES.map((e) => e.second.type)).size).toBe(3);
  });

  it('a network error, an error status and a missing sample are each fetch_failed, and the workbook is kept', async () => {
    for (const how of ['network', 'status', 'missing'] as const) {
      vi.clearAllTimers();
      await playService({ kind: 'sample', first: { type: 'fail', atMs: 100, how }, gapMs: 0, second: { type: 'ok', atMs: 100 } });
    }
  });

  it('a fetch that fails at 14 999 ms is fetch_failed, and one that fails at 15 001 ms is fetch_timeout', async () => {
    await playService({ kind: 'sample', first: { type: 'fail', atMs: 14999, how: 'status' }, gapMs: 0, second: { type: 'fail', atMs: 15001, how: 'missing' } });
    vi.clearAllTimers();
    await play({ kind: 'sample', first: { type: 'fail', atMs: 14999, how: 'status' }, gapMs: 0, second: { type: 'fail', atMs: 15001, how: 'missing' } });
  });

  it('a File read that is ok at 15 000 ms is kept, and one at 15 001 ms is read_timeout', async () => {
    await play({ kind: 'file', first: { type: 'ok', atMs: 15000 }, gapMs: 0, second: { type: 'ok', atMs: 15001 } });
  });
});
