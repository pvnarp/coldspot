import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FormulaEngine } from '../engine/FormulaEngine';
import { ScenarioRejectedError } from '../engine/validateRequest';
import { pivotTableFinding } from '../model/findings';
import { isPlainData } from '../model/isPlainData';
import { describeEngineFailure } from '../model/rejections';
import type { EngineFailure } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker, restoreFailingEngine } from '../testing/fakeWorker';
import type { FakeWorkerOptions } from '../testing/fakeWorker';
import { attachImportHost } from '../worker/importHost';
import type { ImportPort } from '../worker/importHost';
import { handleEngineRequest } from '../worker/host';
import type { WorkerLike } from './channel';
import { wrapWorker } from './channel';
import { EngineClient, EngineFailureError, ENGINE_TIMEOUT_MS, createEngineWorker } from './EngineClient';

const MARKER = 'MARKER-client-text-7731';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function formula(address: string, text: string): CellModel {
  return { address, kind: 'formula', formula: text };
}
function book(cells: CellModel[] = [num('A1', 1), formula('B1', 'A1+1')], sheetName = 'Sheet1', fileName = 'book.xlsx'): WorkbookModel {
  return {
    fileName,
    date1904: false,
    sheets: [{ name: sheetName, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}

const runB1: ScenarioRequest = {
  inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }],
  outputs: [{ sheet: 'Sheet1', address: 'B1' }],
};

interface Rig {
  client: EngineClient;
  workers: FakeWorker[];
  failures: EngineFailure[];
}

function rig(optionsFor: (generation: number) => FakeWorkerOptions = () => ({})): Rig {
  const workers: FakeWorker[] = [];
  const failures: EngineFailure[] = [];
  const client = new EngineClient({
    createWorker: (): WorkerLike => {
      const worker = new FakeWorker(optionsFor(workers.length + 1));
      workers.push(worker);
      return worker;
    },
  });
  client.onFailure((failure) => failures.push(failure));
  return { client, workers, failures };
}

// Settles a promise into a value so a test can read whether it has settled, without an unhandled
// rejection.
function watch<T>(promise: Promise<T>): { state: () => 'pending' | 'resolved' | 'rejected'; value: () => Promise<unknown> } {
  let state: 'pending' | 'resolved' | 'rejected' = 'pending';
  const settled = promise.then(
    (value): unknown => {
      state = 'resolved';
      return value;
    },
    (error: unknown): unknown => {
      state = 'rejected';
      return error;
    },
  );
  return { state: () => state, value: () => settled };
}

function failureOf(error: unknown): EngineFailure {
  if (!(error instanceof EngineFailureError)) throw new Error('expected an EngineFailureError');
  return error.failure;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('EngineClient: requests and answers', () => {
  it('loads a workbook: posts { id, type, model, notices } and returns the loaded outcome', async () => {
    const { client, workers } = rig();
    const notice = pivotTableFinding('Sheet1');
    const model = book();
    const outcome = await client.load(model, [notice]);
    expect(workers[0]?.received[0]).toEqual({ id: 1, type: 'load', model, notices: [notice] });
    expect(isPlainData(workers[0]?.received[0])).toBe(true);
    expect(outcome).toEqual({
      status: 'loaded',
      summary: { fileName: 'book.xlsx', sheets: [{ name: 'Sheet1', visibility: 'visible', formulaCellCount: 1 }] },
      findings: [notice],
    });
  });

  it('returns a partial load without restarting the worker', async () => {
    const { client, workers, failures } = rig();
    const outcome = await client.load(book([num('A1', 1), num('A1048577', 2)]), []);
    if (outcome.status !== 'partial') throw new Error('expected partial');
    expect(outcome.partialLoad.failedSheets).toEqual([{ name: 'Sheet1', reason: 'out_of_range' }]);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(false);
    expect(failures).toEqual([]);
    expect(client.generation).toBe(1);
    expect(client.state).toBe('ready');
  });

  it('runs a scenario and returns the outcome', async () => {
    const { client } = rig();
    await client.load(book(), []);
    const outcome = await client.runScenario(runB1);
    expect(outcome.results).toEqual([{ kind: 'value', value: 6 }]);
    expect(typeof outcome.runDurationMs).toBe('number');
  });

  it('a rejected answer rejects with ScenarioRejectedError and keeps the worker', async () => {
    const { client, workers, failures } = rig();
    await client.load(book(), []);
    const bad: ScenarioRequest = { inputs: [{ sheet: 'Nope', address: 'A1', value: 1 }], outputs: [] };
    const error = await client.runScenario(bad).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ScenarioRejectedError);
    expect((error as ScenarioRejectedError).rejection).toEqual({
      code: 'invalid_request',
      items: [
        {
          list: 'inputs',
          position: 1,
          requestPosition: 1,
          sheet: 'Nope',
          address: 'A1',
          reasons: ['unknown_sheet'],
        },
      ],
    });
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(false);
    expect(failures).toEqual([]);
    expect((await client.runScenario(runB1)).results).toEqual([{ kind: 'value', value: 6 }]);
  });

  it('a run before any load rejects with no_workbook and keeps the worker', async () => {
    const { client, failures } = rig();
    const error = await client.runScenario(runB1).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ScenarioRejectedError);
    expect((error as ScenarioRejectedError).rejection).toEqual({ code: 'no_workbook' });
    expect(failures).toEqual([]);
  });
});

describe('EngineClient: request ids', () => {
  it('starts at 1 and never uses 0, so id 0 stays the id of a malformed message', async () => {
    const { client, workers } = rig();
    await client.load(book(), []);
    await client.runScenario(runB1);
    await client.runScenario(runB1);
    const ids = (workers[0]?.received ?? []).map((m) => (m as { id: number }).id);
    expect(ids).toEqual([1, 2, 3]);
  });

  it('does not reuse an id after a restart', async () => {
    const { client, workers } = rig((generation) => ({ onRequest: () => (generation === 1 ? 'silent' : 'host') }));
    const first = watch(client.load(book(), []));
    await vi.advanceTimersByTimeAsync(ENGINE_TIMEOUT_MS);
    await first.value();
    await client.load(book(), []);
    expect(workers.map((w) => (w.received[0] as { id: number }).id)).toEqual([1, 2]);
  });

  it('pins the facts about the hosts: a malformed message gets id 0, category engine from the engine host and protocol from the import host', () => {
    expect(handleEngineRequest(new FormulaEngine(), 'not a message')).toStrictEqual({
      id: 0,
      type: 'fault',
      fault: { category: 'engine', code: 'unexpected_message' },
    });
    const sent: unknown[] = [];
    const port: ImportPort = { onmessage: null, postMessage: (m): void => void sent.push(m) };
    attachImportHost(port);
    port.onmessage?.({ data: 'not a message' });
    expect(sent).toStrictEqual([{ id: 0, type: 'fault', fault: { category: 'protocol', code: 'unexpected_message' } }]);
  });

  it('a fault with id 0 from the engine host fails the worker with its code (reading: the client never sends a malformed message, so the worker is in an unknown state)', async () => {
    const { client, workers, failures } = rig((): FakeWorkerOptions => ({ onRequest: () => 'silent' }));
    const pending = watch(client.load(book(), []));
    const queued = watch(client.runScenario(runB1));
    workers[0]?.feedHost('not a message');
    await vi.advanceTimersByTimeAsync(0);
    const expected: EngineFailure = { kind: 'fault', code: 'unexpected_message' };
    expect(failureOf(await pending.value())).toEqual(expected);
    expect(failureOf(await queued.value())).toEqual(expected);
    expect(failures).toEqual([expected]);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('a fault with id 0 and category protocol, as the import host sends it, fails the same way', async () => {
    const { client, workers, failures } = rig((): FakeWorkerOptions => ({ onRequest: () => 'silent' }));
    const pending = watch(client.load(book(), []));
    workers[0]?.deliver({ id: 0, type: 'fault', fault: { category: 'protocol', code: 'unexpected_message' } });
    expect(failureOf(await pending.value())).toEqual({ kind: 'fault', code: 'unexpected_message' });
    expect(failures).toHaveLength(1);
  });

  it('a fault with id 0 when nothing is pending still reports one failure and ends the worker', async () => {
    const { client, workers, failures } = rig();
    await client.load(book(), []);
    workers[0]?.deliver({ id: 0, type: 'fault', fault: { category: 'engine', code: 'unexpected_message' } });
    expect(failures).toEqual([{ kind: 'fault', code: 'unexpected_message' }]);
    expect(client.state).toBe('failed');
    expect(workers[0]?.terminated).toBe(true);
  });
});

describe('EngineClient: unknown answers', () => {
  it('drops an answer with an unknown id, a fault with an unknown nonzero id and non-object data', async () => {
    const { client, workers, failures } = rig((): FakeWorkerOptions => ({ onRequest: () => 'silent' }));
    const pending = watch(client.load(book(), []));
    const worker = workers[0];
    worker?.deliver({ id: 999, type: 'loaded', summary: { fileName: 'x', sheets: [] }, findings: [] });
    worker?.deliver({ id: 2, type: 'loaded', summary: { fileName: 'x', sheets: [] }, findings: [] });
    worker?.deliver({ id: 7, type: 'fault', fault: { category: 'engine', code: 'load_exception' } });
    worker?.deliver('junk');
    worker?.deliver(null);
    worker?.deliver(42);
    await vi.advanceTimersByTimeAsync(0);
    expect(pending.state()).toBe('pending');
    expect(failures).toEqual([]);
    expect(worker?.terminated).toBe(false);
    worker?.deliver({ id: 1, type: 'loaded', summary: { fileName: 'real', sheets: [] }, findings: [] });
    expect(await pending.value()).toEqual({ status: 'loaded', summary: { fileName: 'real', sheets: [] }, findings: [] });
  });

  it('ignores a late answer from a terminated worker', async () => {
    const { client, workers, failures } = rig((generation) => ({ onRequest: () => (generation === 1 ? 'hold' : 'host') }));
    const first = watch(client.load(book([num('A1', 1)], 'Old', 'old.xlsx'), []));
    await vi.advanceTimersByTimeAsync(ENGINE_TIMEOUT_MS);
    expect(failureOf(await first.value())).toEqual({ kind: 'timeout', afterMs: 10000 });
    workers[0]?.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(failures).toHaveLength(1);
    expect(client.generation).toBe(1);
    const second = await client.load(book([num('A1', 2)], 'New', 'new.xlsx'), []);
    if (second.status !== 'loaded') throw new Error('expected loaded');
    expect(second.summary.fileName).toBe('new.xlsx');
    expect(client.generation).toBe(2);
    workers[0]?.release();
    workers[0]?.deliver({ id: 1, type: 'loaded', summary: { fileName: 'old.xlsx', sheets: [] }, findings: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(failures).toHaveLength(1);
    expect(client.state).toBe('ready');
  });

  it('answers of the wrong type for the request fail the worker as an unexpected message', async () => {
    const { client, failures } = rig((): FakeWorkerOptions => ({
      onRequest: (message) => ({ respond: { id: (message as { id: number }).id, type: 'ran', outcome: { results: [], runDurationMs: 0 } } }),
    }));
    const error = await client.load(book(), []).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'fault', code: 'unexpected_message' });
    expect(failures).toEqual([{ kind: 'fault', code: 'unexpected_message' }]);
    expect(client.state).toBe('failed');
  });
});

describe('EngineClient: the 10 000 ms timer', () => {
  it('does not fail a load at 9 999 ms and fails it at 10 000 ms', async () => {
    const { client, workers, failures } = rig((): FakeWorkerOptions => ({ onRequest: () => 'silent' }));
    const pending = watch(client.load(book(), []));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(pending.state()).toBe('pending');
    expect(failures).toEqual([]);
    expect(workers[0]?.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(failureOf(await pending.value())).toEqual({ kind: 'timeout', afterMs: 10000 });
    expect(failures).toEqual([{ kind: 'timeout', afterMs: 10000 }]);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('does not fail a silent run at 9 999 ms and fails it at 10 000 ms (13.6)', async () => {
    const { client, failures } = rig((): FakeWorkerOptions => ({ onRequest: (_m, index) => (index === 0 ? 'host' : 'silent') }));
    await client.load(book(), []);
    const pending = watch(client.runScenario(runB1));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(pending.state()).toBe('pending');
    expect(failures).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(failureOf(await pending.value())).toEqual({ kind: 'timeout', afterMs: 10000 });
    expect(failures).toHaveLength(1);
  });

  it('starts the timer of a queued request when it is posted, not when it is queued', async () => {
    const { client, workers } = rig((): FakeWorkerOptions => ({ onRequest: (_m, index) => (index === 0 ? 'hold' : 'silent') }));
    const first = watch(client.load(book(), []));
    const second = watch(client.runScenario(runB1));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(workers[0]?.received).toHaveLength(1);
    workers[0]?.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(first.state()).toBe('resolved');
    expect(workers[0]?.received).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(second.state()).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(failureOf(await second.value())).toEqual({ kind: 'timeout', afterMs: 10000 });
  });

  it('an answer before the limit clears the timer: no failure later', async () => {
    const { client, failures } = rig();
    await client.load(book(), []);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(failures).toEqual([]);
    expect(client.state).toBe('ready');
  });
});

describe('EngineClient: worker failures', () => {
  it.each([
    ['error', 'error'],
    ['messageerror', 'messageerror'],
  ] as const)('an %s event rejects every pending request with one failure and emits it once', async (_name, action) => {
    const { client, workers, failures } = rig((): FakeWorkerOptions => ({ onRequest: () => action }));
    const first = watch(client.load(book(), []));
    const second = watch(client.runScenario(runB1));
    await vi.advanceTimersByTimeAsync(0);
    workers[0]?.emitError();
    workers[0]?.emitMessageError();
    const expected: EngineFailure = { kind: 'worker_error' };
    expect(failureOf(await first.value())).toEqual(expected);
    expect(failureOf(await second.value())).toEqual(expected);
    expect(failures).toEqual([expected]);
    expect(workers[0]?.terminateCalls).toBe(1);
    expect(client.state).toBe('failed');
  });

  it('a postMessage that throws is a worker failure and the next load starts generation + 1', async () => {
    const { client, workers, failures } = rig((generation) => ({ onRequest: () => (generation === 1 ? 'throw' : 'host') }));
    const error = await client.load(book(), []).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'worker_error' });
    expect(failures).toHaveLength(1);
    expect(client.generation).toBe(1);
    expect((await client.load(book(), [])).status).toBe('loaded');
    expect(client.generation).toBe(2);
    expect(workers).toHaveLength(2);
  });

  it('a request that cannot be cloned fails the worker and copies no text of the clone error', async () => {
    const { client, failures } = rig();
    await client.load(book(), []);
    const request = {
      inputs: [{ sheet: 'Sheet1', address: 'A1', value: ((): number => 1) as unknown as number }],
      outputs: [],
    } satisfies ScenarioRequest;
    const error = await client.runScenario(request).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'worker_error' });
    expect(failures).toEqual([{ kind: 'worker_error' }]);
  });

  it('a fault answer to a load fails the worker with its code', async () => {
    const { client, failures } = rig((): FakeWorkerOptions => ({ engine: new FormulaEngine({ build: () => { throw new Error(MARKER); } }) }));
    const error = await client.load(book(), []).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'fault', code: 'load_exception' });
    expect(failures).toEqual([{ kind: 'fault', code: 'load_exception' }]);
  });
});

describe('EngineClient: restore failure (7.9)', () => {
  it.each(['throws', 'differs'] as const)(
    'a restore that %s answers fault restore_exception: the run and the request waiting behind it are rejected, one failure, no results, and the next load starts generation + 1',
    async (mode) => {
      const { client, workers, failures } = rig((generation) => (generation === 1 ? { engine: restoreFailingEngine(mode) } : {}));
      expect((await client.load(book(), [])).status).toBe('loaded');
      const first = watch(client.runScenario(runB1));
      const second = watch(client.runScenario(runB1));
      const expected: EngineFailure = { kind: 'fault', code: 'restore_exception' };
      const firstError = await first.value();
      const secondError = await second.value();
      expect(first.state()).toBe('rejected');
      expect(second.state()).toBe('rejected');
      expect(firstError).toBeInstanceOf(EngineFailureError);
      expect(failureOf(firstError)).toEqual(expected);
      expect(failureOf(secondError)).toEqual(expected);
      expect(failures).toEqual([expected]);
      expect(workers[0]?.terminated).toBe(true);
      // The second request was never posted, so the worker saw load and one run only.
      expect(workers[0]?.received).toHaveLength(2);
      expect(client.generation).toBe(1);
      const reloaded = await client.load(book([num('A1', 7), formula('B1', 'A1+1')]), []);
      expect(reloaded.status).toBe('loaded');
      expect(client.generation).toBe(2);
      expect(workers).toHaveLength(2);
      expect((await client.runScenario(runB1)).results).toEqual([{ kind: 'value', value: 6 }]);
    },
  );
});

describe('EngineClient: unsupported browser', () => {
  it('fails with unsupported_browser naming Web Workers, makes no generation, and recovers when workers exist', async () => {
    let available = false;
    const workers: FakeWorker[] = [];
    const failures: EngineFailure[] = [];
    const client = new EngineClient({
      createWorker: (): WorkerLike | undefined => {
        if (!available) return undefined;
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    client.onFailure((f) => failures.push(f));
    const error = await client.load(book(), []).then(
      () => undefined,
      (e: unknown) => e,
    );
    const expected: EngineFailure = { kind: 'unsupported_browser', missing: 'Web Workers' };
    expect(failureOf(error)).toEqual(expected);
    expect((error as Error).message).toBe(describeEngineFailure(expected));
    expect((error as Error).message).toContain('Web Workers');
    expect(failures).toEqual([expected]);
    expect(client.generation).toBe(0);
    expect(client.state).toBe('failed');
    available = true;
    expect((await client.load(book(), [])).status).toBe('loaded');
    expect(client.generation).toBe(1);
  });

  it('the default factory finds no Worker in this environment', async () => {
    vi.stubGlobal('Worker', undefined);
    expect(createEngineWorker()).toBeUndefined();
    const client = new EngineClient();
    const error = await client.runScenario(runB1).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'unsupported_browser', missing: 'Web Workers' });
  });
});

describe('real Worker adapter', () => {
  it('createEngineWorker builds a module worker from the engine entry and wrapWorker forwards its events', () => {
    const made: { url: string; options: unknown }[] = [];
    class NativeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onmessageerror: (() => void) | null = null;
      posted: unknown[] = [];
      terminated = 0;
      constructor(url: URL, options: unknown) {
        made.push({ url: url.href, options });
        natives.push(this);
      }
      postMessage(message: unknown, transfer?: unknown): void {
        this.posted.push([message, transfer]);
      }
      terminate(): void {
        this.terminated += 1;
      }
    }
    const natives: NativeWorker[] = [];
    vi.stubGlobal('Worker', NativeWorker);
    const worker = createEngineWorker();
    expect(made).toHaveLength(1);
    expect(made[0]?.url.endsWith('/src/worker/engine.worker.ts')).toBe(true);
    expect(made[0]?.options).toEqual({ type: 'module' });
    const seen: string[] = [];
    worker?.connect({
      message: (d): void => void seen.push(`message:${String(d)}`),
      error: (): void => void seen.push('error'),
      messageerror: (): void => void seen.push('messageerror'),
    });
    natives[0]?.onmessage?.({ data: 'a' });
    natives[0]?.onerror?.();
    natives[0]?.onmessageerror?.();
    worker?.postMessage('m');
    worker?.terminate();
    expect(seen).toEqual(['message:a', 'error', 'messageerror']);
    expect(natives[0]?.posted).toEqual([['m', undefined]]);
    expect(natives[0]?.terminated).toBe(1);
    expect(typeof wrapWorker).toBe('function');
  });
});

describe('EngineClient: no library text crosses', () => {
  function everything(error: unknown, failures: EngineFailure[]): string {
    const e = error as Error;
    return JSON.stringify({ name: e.name, message: e.message, failure: (e as EngineFailureError).failure, failures });
  }

  it('a library error whose message holds a marker, with the marker also in the file name, sheet and values, leaves no marker', async () => {
    const writers = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const model = book([{ address: 'A1', kind: 'constant', value: { type: 'text', value: MARKER } }], MARKER, `${MARKER}.xlsx`);
    const { client, failures } = rig((): FakeWorkerOptions => ({
      engine: new FormulaEngine({ build: () => { throw new Error(MARKER); } }),
    }));
    const error = await client.load(model, []).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'fault', code: 'load_exception' });
    expect(everything(error, failures)).not.toContain(MARKER);
    for (const writer of writers) expect(writer).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('a worker answer that carries extra text in its fault is read for its code only', async () => {
    const { client, failures } = rig((): FakeWorkerOptions => ({
      onRequest: (message) => ({
        respond: {
          id: (message as { id: number }).id,
          type: 'fault',
          fault: { category: 'engine', code: 'load_exception', message: MARKER, detail: MARKER },
          message: MARKER,
        },
      }),
    }));
    const error = await client.load(book([num('A1', 1)], MARKER, `${MARKER}.xlsx`), []).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'fault', code: 'load_exception' });
    expect(Object.keys(failureOf(error)).sort()).toEqual(['code', 'kind']);
    expect(everything(error, failures)).not.toContain(MARKER);
  });

  it('a fault with an unknown code is read as unexpected_message', async () => {
    const { client } = rig((): FakeWorkerOptions => ({
      onRequest: (message) => ({
        respond: { id: (message as { id: number }).id, type: 'fault', fault: { category: 'engine', code: MARKER } },
      }),
    }));
    const error = await client.load(book(), []).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failureOf(error)).toEqual({ kind: 'fault', code: 'unexpected_message' });
    expect(JSON.stringify(error)).not.toContain(MARKER);
  });

  it('a request that cannot be cloned leaves no clone error text', async () => {
    const { client, failures } = rig();
    await client.load(book(), []);
    const request = {
      inputs: [{ sheet: MARKER, address: 'A1', value: ((): number => 1) as unknown as number }],
      outputs: [],
    } satisfies ScenarioRequest;
    const error = await client.runScenario(request).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(everything(error, failures)).not.toContain(MARKER);
    expect(everything(error, failures)).not.toContain('FAKE-POST-FAILURE');
  });
});
