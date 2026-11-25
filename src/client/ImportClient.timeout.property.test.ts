import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { ImportRejection } from '../model/rejections';
import type { WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { arbImportDuration, IMPORT_DURATION_EXAMPLES, IMPORT_LIMIT_MS, READ_LIMIT_MS } from '../testing/arbImportDuration';
import type { ImportDuration } from '../testing/arbImportDuration';
import type { WorkerHandlers, WorkerLike } from './channel';
import { ImportClient } from './ImportClient';
import type { ImportResult } from './ImportClient';

// Property 32: an import is cancelled exactly when the worker takes longer than 30 000 ms, counted
// from the post of the bytes. This file runs through Vitest in the container (the session is
// headless); it is not a run in the Kiro IDE. Limit: a fake worker and a fake clock prove the
// client's timing logic, not how a browser schedules a real worker. The client keeps no workbook:
// "a loaded workbook is kept" is checked as "a failure is a rejection with no model, and the
// result of the earlier import is untouched". The discard rules belong to task 20.10.

const MODEL: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [] }],
  names: [],
  externalLinks: [],
};

const TIMED_OUT: ImportResult = { ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } };

// Answers with an `imported` message after `workerMs`. It never sends anything that carries a
// timeout code, so any `import_timeout` in a result was produced by the client.
class TimedWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  terminateCalls = 0;
  readonly sentTypes: string[] = [];
  private readonly workerMs: number;

  constructor(workerMs: number) {
    this.workerMs = workerMs;
  }

  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }

  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    setTimeout(() => {
      this.sentTypes.push('imported');
      this.handlers?.message({ id, type: 'imported', model: MODEL, notices: [] });
    }, this.workerMs);
  }

  terminate(): void {
    this.terminateCalls += 1;
  }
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

interface Opened {
  result: ImportResult;
  worker: TimedWorker;
}

// One file: the read or fetch time passes first, then the bytes are posted and the clock counts the
// worker; after the answer, the engine load time passes.
async function openFile(client: ImportClient, workers: TimedWorker[], duration: ImportDuration): Promise<Opened> {
  await vi.advanceTimersByTimeAsync(duration.readMs);
  const before = workers.length;
  let settled = false;
  const pending = client.importBytes(new ArrayBuffer(8), 'book.xlsx').then((result) => {
    settled = true;
    return result;
  });
  const worker = workers[before];
  if (worker === undefined) throw new Error('the client made no worker');
  const expectTimeout = duration.workerMs > IMPORT_LIMIT_MS;

  if (expectTimeout) {
    await vi.advanceTimersByTimeAsync(IMPORT_LIMIT_MS);
    // At exactly 30 000 ms the import is still running.
    expect(settled).toBe(false);
    expect(worker.terminateCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result).toEqual(TIMED_OUT);
    expect(worker.terminateCalls).toBe(1);
    // The late answer arrives at workerMs and is ignored.
    await vi.advanceTimersByTimeAsync(duration.workerMs - IMPORT_LIMIT_MS - 1);
    expect(worker.sentTypes).toEqual(['imported']);
    expect(worker.terminateCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(duration.engineLoadMs);
    expect(worker.terminateCalls).toBe(1);
    return { result, worker };
  }

  await vi.advanceTimersByTimeAsync(duration.workerMs);
  const result = await pending;
  expect(result).toEqual({ ok: true, model: MODEL, notices: [] });
  expect(worker.terminateCalls).toBe(1);
  // The engine load time, and any time after it, change nothing.
  await vi.advanceTimersByTimeAsync(duration.engineLoadMs);
  expect(worker.terminateCalls).toBe(1);
  return { result, worker };
}

async function playTwoFiles(first: ImportDuration, second: ImportDuration): Promise<void> {
  const workers: TimedWorker[] = [];
  let next = first.workerMs;
  const client = new ImportClient({
    createWorker: (): WorkerLike => {
      const worker = new TimedWorker(next);
      workers.push(worker);
      return worker;
    },
  });

  const earlier = await openFile(client, workers, first);
  const keptByCaller = earlier;
  const snapshot = JSON.stringify(keptByCaller.result);

  // A file opened again gets a new worker and a new 30 s timer counted from its own bytes.
  next = second.workerMs;
  const again = await openFile(client, workers, second);
  expect(workers).toHaveLength(2);
  expect(again.worker).not.toBe(earlier.worker);
  expect(again.result.ok).toBe(second.workerMs <= IMPORT_LIMIT_MS);

  // A failure is a rejection with no model, and the earlier result is unchanged by it.
  if (!again.result.ok) {
    expect('model' in again.result).toBe(false);
    const rejection: ImportRejection = again.result.rejection;
    expect(rejection).toEqual({ code: 'import_timeout', limitMs: 30000 });
  }
  expect(JSON.stringify(keptByCaller.result)).toBe(snapshot);
}

describe('Property 32: An import is cancelled exactly when it takes longer than 30 seconds, counted from the bytes', () => {
  // Feature: workbook-import-formula-runner, Property 32: An import is cancelled exactly when it takes longer than 30 seconds, counted from the bytes
  it('Feature: workbook-import-formula-runner, Property 32: An import is cancelled exactly when it takes longer than 30 seconds, counted from the bytes', async () => {
    await fc.assert(
      fc.asyncProperty(arbImportDuration, arbImportDuration, async (first, second) => {
        await playTwoFiles(first, second);
      }),
      {
        numRuns: 150,
        examples: IMPORT_DURATION_EXAMPLES.map((d, index) => [d, IMPORT_DURATION_EXAMPLES[(index * 7 + 3) % IMPORT_DURATION_EXAMPLES.length] ?? d] as [ImportDuration, ImportDuration]),
      },
    );
  });

  it('the fixed examples cover both sides of the limit and the read time bounds, whatever the seed', () => {
    const timeouts = IMPORT_DURATION_EXAMPLES.filter((d) => d.workerMs > IMPORT_LIMIT_MS);
    const successes = IMPORT_DURATION_EXAMPLES.filter((d) => d.workerMs <= IMPORT_LIMIT_MS);
    expect(timeouts.length).toBeGreaterThanOrEqual(6);
    expect(successes.length).toBeGreaterThanOrEqual(9);
    for (const worker of [29999, 30000, 30001]) {
      expect(IMPORT_DURATION_EXAMPLES.some((d) => d.workerMs === worker)).toBe(true);
    }
    expect(Math.max(...IMPORT_DURATION_EXAMPLES.map((d) => d.readMs))).toBe(READ_LIMIT_MS);
    expect(Math.min(...IMPORT_DURATION_EXAMPLES.map((d) => d.readMs))).toBe(0);
  });

  it('a read of 15 000 ms followed by a worker of 30 000 ms succeeds, and by 30 001 ms times out', async () => {
    await playTwoFiles(
      { workerMs: 30000, readMs: READ_LIMIT_MS, engineLoadMs: 60000 },
      { workerMs: 30001, readMs: READ_LIMIT_MS, engineLoadMs: 0 },
    );
  });
});
