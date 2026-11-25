import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { arbImportDuration, IMPORT_DURATION_EXAMPLES, IMPORT_LIMIT_MS, READ_LIMIT_MS } from '../testing/arbImportDuration';
import type { ImportDuration } from '../testing/arbImportDuration';
import { FakeWorker } from '../testing/fakeWorker';
import type { WorkerHandlers, WorkerLike } from './channel';
import { EngineClient } from './EngineClient';
import { ImportClient } from './ImportClient';
import type { ImportResult } from './ImportClient';
import { WorkbookService } from './WorkbookService';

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
  private readonly model: WorkbookModel;

  constructor(workerMs: number, model: WorkbookModel = MODEL) {
    this.workerMs = workerMs;
    this.model = model;
  }

  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }

  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    setTimeout(() => {
      this.sentTypes.push('imported');
      this.handlers?.message({ id, type: 'imported', model: this.model, notices: [] });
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
    expect(again.result).toEqual({ ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } });
  }
  expect(JSON.stringify(keptByCaller.result)).toBe(snapshot);
}

// The same rule through one WorkbookService, so the read, the import and the engine load all take
// their generated time on the fake clock, and a timed-out import of file B is seen to keep the
// workbook A loaded before it (PR #34 review round 1, should fix 2). The File is a fake whose
// arrayBuffer settles after `readMs`, read by the service's own bounded read. The engine answers
// after `engineLoadMs` modulo 10 000 ms, so its own 10 000 ms limit never fires here (Property 27
// covers that limit).
const ENGINE_LIMIT_MS = 10000;
const engineMsOf = (d: ImportDuration): number => d.engineLoadMs % ENGINE_LIMIT_MS;

function delayedFile(name: string, readMs: number): File {
  const arrayBuffer = (): Promise<ArrayBuffer> =>
    new Promise((resolve) => {
      setTimeout(() => {
        resolve(new ArrayBuffer(8));
      }, readMs);
    });
  return { name, size: 8, arrayBuffer } as unknown as File;
}

async function playService(first: ImportDuration, second: ImportDuration): Promise<void> {
  let current = first;
  let fileName = 'a.xlsx';
  const engine = new EngineClient({
    createWorker: (): WorkerLike => {
      const worker: FakeWorker = new FakeWorker({
        // A load of 0 ms answers in a microtask: the fake clock moves a 0 ms timer made during a
        // tick to 1 ms later.
        onRequest: () => {
          const ms = engineMsOf(current);
          if (ms === 0) return 'host';
          setTimeout(() => {
            worker.release();
          }, ms);
          return 'hold';
        },
      });
      return worker;
    },
  });
  const importer = new ImportClient({ createWorker: () => new TimedWorker(current.workerMs, { ...MODEL, fileName }) });
  const service = new WorkbookService({ engine, importer });
  const errorSpy = consoleSpies[CONSOLE_WRITERS.indexOf('error')];

  const open = async (duration: ImportDuration, name: string): Promise<boolean> => {
    current = duration;
    fileName = name;
    const ok = duration.workerMs <= IMPORT_LIMIT_MS;
    let done = false;
    const opened = service.open({ kind: 'files', files: [delayedFile(name, duration.readMs)] }).then(() => {
      done = true;
    });
    // The open ends only once the read, the import and (on success) the engine load have all
    // taken their time: one millisecond earlier it is still loading.
    const total = duration.readMs + (ok ? duration.workerMs + engineMsOf(duration) : IMPORT_LIMIT_MS + 1);
    await vi.advanceTimersByTimeAsync(total - 1);
    expect(done).toBe(false);
    expect(service.loading).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    // Work posted at this instant (the engine request after the import answer) runs without the
    // clock moving: each pass fires only the timers due now.
    for (let pass = 0; pass < 20 && !done; pass += 1) await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    await opened;
    expect(errorSpy?.mock.calls).toEqual(ok ? [] : [[{ category: 'import', code: 'timeout' }]]);
    errorSpy?.mockClear();
    return ok;
  };

  const firstOk = await open(first, 'a.xlsx');
  const before = service.state.current;
  if (firstOk) expect(before?.summary.fileName).toBe('a.xlsx');
  else expect(before).toBeNull();

  const secondOk = await open(second, 'b.xlsx');
  if (secondOk) {
    expect(service.state.current?.summary.fileName).toBe('b.xlsx');
    expect(service.state.rejection).toBeNull();
  } else {
    expect(service.state.current).toBe(before);
    expect(service.state.rejection).toEqual({ code: 'import_timeout', limitMs: 30000 });
  }
  // Late answers from a terminated Import_Worker change nothing.
  const settled = service.state;
  await vi.advanceTimersByTimeAsync(90000);
  expect(service.state).toBe(settled);
  expect(errorSpy?.mock.calls).toEqual([]);
}

describe('Property 32 through the service: the read, the import and the engine load on one clock', () => {
  it('Feature: workbook-import-formula-runner, Property 32: An import is cancelled exactly when it takes longer than 30 seconds, counted from the bytes (through one WorkbookService)', async () => {
    await fc.assert(
      fc.asyncProperty(arbImportDuration, arbImportDuration, async (first, second) => {
        await playService(first, second);
      }),
      {
        numRuns: 100,
        examples: IMPORT_DURATION_EXAMPLES.map((d, index) => [d, IMPORT_DURATION_EXAMPLES[(index * 7 + 3) % IMPORT_DURATION_EXAMPLES.length] ?? d] as [ImportDuration, ImportDuration]),
      },
    );
  });

  it('a read of 14 000 ms followed by an import of 29 000 ms succeeds: the limits do not add', async () => {
    await playService({ workerMs: 29000, readMs: 14000, engineLoadMs: 5000 }, { workerMs: 29000, readMs: 14000, engineLoadMs: 9999 });
  });

  it('file B timing out keeps workbook A, and B at 30 000 ms replaces it', async () => {
    await playService({ workerMs: 1000, readMs: 0, engineLoadMs: 0 }, { workerMs: 30001, readMs: 15000, engineLoadMs: 0 });
    await playService({ workerMs: 1000, readMs: 15000, engineLoadMs: 0 }, { workerMs: 30000, readMs: 15000, engineLoadMs: 9999 });
  });
});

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
