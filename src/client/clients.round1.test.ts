import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { ScenarioRejectedError } from '../engine/validateRequest';
import type { EngineFailure } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import { describePartialLoad } from '../model/summary';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { boundedBytes } from './boundedBytes';
import type { BytesOutcome } from './boundedBytes';
import { wrapWorker } from './channel';
import type { Timer, WorkerHandlers, WorkerLike } from './channel';
import { EngineClient, EngineFailureError } from './EngineClient';
import { ImportClient } from './ImportClient';
import { initialWorkbookState, workbookReducer } from './workbookState';
import type { LoadedWorkbook, WorkbookState } from './workbookState';
import { WorkbookService } from './WorkbookService';

// PR #34 review round 1 (Codex, head a113651): one test per finding that the code fixes, each
// shown to fail before its fix. Owner decision 2026-11-25, "Fix the group 20 review, models
// included".

const MARKER = 'MARKER-clients-round1-6620';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function book(): WorkbookModel {
  const cells: CellModel[] = [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }];
  return { fileName: 'book.xlsx', date1904: false, sheets: [{ name: 'Sheet1', visibility: 'visible', cells }], names: [], externalLinks: [] };
}
const runB1: ScenarioRequest = { inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }], outputs: [{ sheet: 'Sheet1', address: 'B1' }] };

function fakeFile(name: string, arrayBuffer: () => Promise<ArrayBuffer> = () => Promise.resolve(new ArrayBuffer(8))): File {
  return { name, size: 8, arrayBuffer } as unknown as File;
}

// A timer that never fires, with a clock the test moves: it models a page whose timer callback is
// late, so an answer is handled before the overdue timer.
function manualTimer(): { clock: { t: number }; timer: Timer } {
  const clock = { t: 0 };
  return { clock, timer: { set: () => ({}), clear: () => undefined, now: () => clock.t } };
}

// An Import_Worker that answers when the test says so.
class HeldImportWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  request: { id: number } | undefined;
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    this.request = message as { id: number };
  }
  terminate(): void {
    // The test delivers the answer itself.
  }
  answer(make: (id: number) => unknown): void {
    this.handlers?.message(make(this.request?.id ?? -1));
  }
}

function okImporter(): ImportClient {
  return new ImportClient({
    createWorker: (): WorkerLike => {
      const worker = new HeldImportWorker();
      const post = worker.postMessage.bind(worker);
      worker.postMessage = (message): void => {
        post(message);
        queueMicrotask(() => {
          worker.answer((id) => ({ id, type: 'imported', model: book(), notices: [] }));
        });
      };
      return worker;
    },
  });
}

const bytesNow = (): Promise<BytesOutcome> => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) });

let errorSpy: MockInstance;
let otherSpies: MockInstance[] = [];
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  otherSpies = CONSOLE_WRITERS.filter((name) => name !== 'error').map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  for (const spy of otherSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  errorSpy.mockRestore();
});
function records(): unknown[][] {
  return errorSpy.mock.calls.map((call) => [...call] as unknown[]);
}

describe('blocking 1: no Web Workers on the normal open path', () => {
  it('a valid file ends with the message naming Web Workers, not an import rejection', async () => {
    const service = new WorkbookService({
      engine: new EngineClient({ createWorker: () => undefined }),
      importer: new ImportClient({ createWorker: () => undefined }),
      readBytes: bytesNow,
    });
    await service.open({ kind: 'files', files: [fakeFile('book.xlsx')] });
    expect(service.state).toEqual({
      phase: 'empty',
      current: null,
      partialLoad: null,
      rejection: null,
      engineFailure: { kind: 'unsupported_browser', missing: 'Web Workers' },
    });
    expect(records()).toEqual([[{ category: 'engine', code: 'unsupported_browser' }]]);
  });
});

describe('blocking 2: only the next load starts a worker after a failure', () => {
  it('a run after a failure is no_workbook and makes no worker; the next load makes one', async () => {
    const workers: FakeWorker[] = [];
    const client = new EngineClient({
      createWorker: (): WorkerLike => {
        const generation = workers.length + 1;
        const worker = new FakeWorker({ onRequest: (_message, index) => (generation === 1 && index === 1 ? 'error' : 'host') });
        workers.push(worker);
        return worker;
      },
    });
    await client.load(book(), []);
    await expect(client.runScenario(runB1)).rejects.toBeInstanceOf(EngineFailureError);
    expect(client.state).toBe('failed');
    const error: unknown = await client.runScenario(runB1).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ScenarioRejectedError);
    expect((error as ScenarioRejectedError).rejection).toEqual({ code: 'no_workbook' });
    expect(workers).toHaveLength(1);
    expect(client.generation).toBe(1);
    expect(client.state).toBe('failed');
    await client.load(book(), []);
    expect(workers).toHaveLength(2);
    expect(client.generation).toBe(2);
  });

  it('the state is starting until the worker first answers, and a silent worker leaves it starting', async () => {
    const { timer } = manualTimer();
    const silent = new EngineClient({ createWorker: () => new FakeWorker({ onRequest: () => 'silent' }), timer });
    void silent.load(book(), []).catch(() => undefined);
    await Promise.resolve();
    expect(silent.state).toBe('starting');
    const answering = new EngineClient({ createWorker: () => new FakeWorker() });
    const pending = answering.load(book(), []);
    expect(answering.state).toBe('starting');
    await pending;
    expect(answering.state).toBe('ready');
  });
});

describe('blocking 3: one message after an engine failure', () => {
  const a: LoadedWorkbook = {
    summary: { fileName: 'a.xlsx', sheets: [] },
    findings: [],
    model: { fileName: 'a.xlsx', date1904: false, sheets: [], names: [], externalLinks: [] },
  };
  const b: LoadedWorkbook = {
    summary: { fileName: 'b.xlsx', sheets: [] },
    findings: [],
    model: { fileName: 'b.xlsx', date1904: false, sheets: [], names: [], externalLinks: [] },
  };
  const failure: EngineFailure = { kind: 'fault', code: 'run_exception' };
  const play = (events: Parameters<typeof workbookReducer>[1][]): WorkbookState => events.reduce(workbookReducer, initialWorkbookState);

  it('a run failure after a rejected open leaves only the failure', () => {
    const state = play([
      { type: 'openStarted' },
      { type: 'loaded', workbook: a },
      { type: 'openStarted' },
      { type: 'importRejected', rejection: { code: 'not_workbook' } },
      { type: 'engineFailed', failure },
    ]);
    expect(state).toEqual({ phase: 'empty', current: null, partialLoad: null, rejection: null, engineFailure: failure });
  });

  it('an open that finishes after a run failure during it leaves only its own outcome', () => {
    const start = [{ type: 'openStarted' }, { type: 'loaded', workbook: a }, { type: 'openStarted' }, { type: 'engineFailed', failure }] as const;
    expect(play([...start, { type: 'loaded', workbook: b }])).toEqual({
      phase: 'ready',
      current: b,
      partialLoad: null,
      rejection: null,
      engineFailure: null,
    });
    expect(play([...start, { type: 'importRejected', rejection: { code: 'empty' } }]).engineFailure).toBeNull();
    const partialLoad = describePartialLoad('c.xlsx', [{ name: 'S', reason: 'too_large' }]);
    expect(play([...start, { type: 'partial', partialLoad }]).engineFailure).toBeNull();
  });
});

describe('blocking 4: the worker error event is cancelled', () => {
  it('wrapWorker calls preventDefault on the error event, so the browser does not also report it', () => {
    const native = {
      onerror: null as ((event?: ErrorEvent) => void) | null,
      onmessage: null,
      onmessageerror: null,
      postMessage: (): void => undefined,
      terminate: (): void => undefined,
    };
    const wrapped = wrapWorker(native as unknown as Worker);
    let errors = 0;
    wrapped.connect({ message: () => undefined, error: () => (errors += 1), messageerror: () => undefined });
    const preventDefault = vi.fn();
    native.onerror?.({ preventDefault } as unknown as ErrorEvent);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(errors).toBe(1);
  });
});

describe('blocking 5: a Worker constructor that throws', () => {
  it('the engine client reports one worker_error, rejects with it, and starts later', async () => {
    let calls = 0;
    const client = new EngineClient({
      createWorker: (): WorkerLike => {
        calls += 1;
        if (calls === 1) throw new Error(MARKER);
        return new FakeWorker();
      },
    });
    const failures: EngineFailure[] = [];
    client.onFailure((failure) => failures.push(failure));
    const error: unknown = await client.load(book(), []).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EngineFailureError);
    expect((error as EngineFailureError).failure).toEqual({ kind: 'worker_error' });
    expect(`${(error as Error).message}${JSON.stringify(error)}`).not.toContain(MARKER);
    expect(failures).toEqual([{ kind: 'worker_error' }]);
    expect(client.state).toBe('failed');
    await client.load(book(), []);
    expect(client.generation).toBe(1);
  });

  it('an import whose worker cannot be made writes the import worker record', async () => {
    const service = new WorkbookService({
      engine: new EngineClient({ createWorker: () => new FakeWorker() }),
      importer: new ImportClient({
        createWorker: (): WorkerLike => {
          throw new Error(MARKER);
        },
      }),
      readBytes: bytesNow,
    });
    await service.open({ kind: 'files', files: [fakeFile('book.xlsx')] });
    expect(service.state.rejection).toEqual({ code: 'unreadable' });
    expect(records()).toEqual([[{ category: 'import', code: 'worker_error' }]]);
  });
});

describe('blocking 6: an answer handled after its limit is a timeout', () => {
  it('engine: an answer read at 10 000 ms fails as a timeout, one at 9 999 ms is kept', async () => {
    for (const [at, ok] of [
      [9_999, true],
      [10_000, false],
    ] as const) {
      const { clock, timer } = manualTimer();
      let worker: FakeWorker | undefined;
      const client = new EngineClient({
        createWorker: (): WorkerLike => {
          worker = new FakeWorker({ onRequest: () => 'hold' });
          return worker;
        },
        timer,
      });
      const outcome = client.load(book(), []).catch((caught: unknown) => caught);
      clock.t = at;
      worker?.release();
      const settled = await outcome;
      if (ok) expect(settled).toMatchObject({ status: 'loaded' });
      else expect((settled as EngineFailureError).failure).toEqual({ kind: 'timeout', afterMs: 10000 });
    }
  });

  it('import: an answer read at 30 001 ms is import_timeout, one at 30 000 ms is kept', async () => {
    for (const [at, ok] of [
      [30_000, true],
      [30_001, false],
    ] as const) {
      const { clock, timer } = manualTimer();
      const worker = new HeldImportWorker();
      const client = new ImportClient({ createWorker: () => worker, timer });
      const result = client.importBytes(new ArrayBuffer(8), 'book.xlsx');
      clock.t = at;
      worker.answer((id) => ({ id, type: 'imported', model: book(), notices: [] }));
      const settled = await result;
      if (ok) expect(settled.ok).toBe(true);
      else expect(settled).toEqual({ ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } });
    }
  });

  it('bytes: a read or a fetch handled at 15 001 ms is a stop, at 15 000 ms it is kept', async () => {
    for (const [at, ok] of [
      [15_000, true],
      [15_001, false],
    ] as const) {
      const { clock, timer } = manualTimer();
      let finish: (bytes: ArrayBuffer) => void = () => undefined;
      const read = boundedBytes(
        { kind: 'file', file: fakeFile('a.xlsx', () => new Promise<ArrayBuffer>((resolve) => (finish = resolve))) },
        { fetchSample: () => Promise.reject(new Error('unused')), timer },
      );
      clock.t = at;
      finish(new ArrayBuffer(8));
      const outcome = await read;
      if (ok) expect(outcome.status).toBe('bytes');
      else expect(outcome).toEqual({ status: 'stopped', rejection: { code: 'read_timeout', step: 'reading the file', limitMs: 15000 } });

      clock.t = 0;
      let fail: (error: unknown) => void = () => undefined;
      const fetched = boundedBytes(
        { kind: 'sample', id: 'commission-basic' },
        { fetchSample: () => new Promise<ArrayBuffer>((_resolve, reject) => (fail = reject)), timer },
      );
      clock.t = at;
      fail(new Error(MARKER));
      const fetchOutcome = await fetched;
      if (ok) expect(fetchOutcome).toEqual({ status: 'failed', rejection: { code: 'fetch_failed', step: 'fetching the sample' } });
      else expect(fetchOutcome).toEqual({ status: 'stopped', rejection: { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 } });
    }
  });
});

describe('blocking 7: a subscriber sees loading end with the last state', () => {
  it('after a load, a rejection and an engine failure during the load', async () => {
    const cases: { service: WorkbookService; file: File }[] = [
      { service: new WorkbookService({ engine: new EngineClient({ createWorker: () => new FakeWorker() }), importer: okImporter(), readBytes: bytesNow }), file: fakeFile('a.xlsx') },
      { service: new WorkbookService({ engine: new EngineClient({ createWorker: () => new FakeWorker() }), importer: okImporter(), readBytes: bytesNow }), file: fakeFile('a.txt') },
      {
        service: new WorkbookService({
          engine: new EngineClient({ createWorker: () => new FakeWorker({ onRequest: () => 'error' }) }),
          importer: okImporter(),
          readBytes: bytesNow,
        }),
        file: fakeFile('a.xlsx'),
      },
    ];
    for (const { service, file } of cases) {
      const seen: boolean[] = [];
      service.subscribe(() => seen.push(service.loading));
      await service.open({ kind: 'files', files: [file] });
      expect(seen[0]).toBe(true);
      expect(seen.at(-1)).toBe(false);
    }
  });
});

describe('should fix 5: answers that break the protocol', () => {
  it('engine: an answer of the wrong type fails before the queued request is posted', async () => {
    let worker: FakeWorker | undefined;
    const client = new EngineClient({
      createWorker: (): WorkerLike => {
        worker = new FakeWorker({
          onRequest: (message) => ({ respond: { id: (message as { id: number }).id, type: 'ran', outcome: { results: [], runDurationMs: 1 } } }),
        });
        return worker;
      },
    });
    const load = client.load(book(), []).catch((caught: unknown) => caught);
    const run = client.runScenario(runB1).catch((caught: unknown) => caught);
    expect(((await load) as EngineFailureError).failure).toEqual({ kind: 'fault', code: 'unexpected_message' });
    expect(((await run) as EngineFailureError).failure).toEqual({ kind: 'fault', code: 'unexpected_message' });
    expect(worker?.received).toHaveLength(1);
  });

  it('import: a client-only code from the worker is unexpected, and extra fields never cross', async () => {
    const codes: string[] = [];
    const timeoutWorker = new HeldImportWorker();
    const timeoutClient = new ImportClient({ createWorker: () => timeoutWorker });
    timeoutClient.onWorkerFailure((code) => codes.push(code));
    const timedOut = timeoutClient.importBytes(new ArrayBuffer(8), 'book.xlsx');
    timeoutWorker.answer((id) => ({ id, type: 'import_rejected', rejection: { code: 'import_timeout', limitMs: 30000 } }));
    expect(await timedOut).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(codes).toEqual(['unexpected_message']);

    const extraWorker = new HeldImportWorker();
    const extraClient = new ImportClient({ createWorker: () => extraWorker });
    const extra = extraClient.importBytes(new ArrayBuffer(8), 'book.xlsx');
    extraWorker.answer((id) => ({ id, type: 'import_rejected', rejection: { code: 'not_workbook', detail: MARKER } }));
    expect(await extra).toEqual({ ok: false, rejection: { code: 'not_workbook' } });
  });
});

describe('should fix 6: listeners come off', () => {
  it('a failed channel replaces the worker handlers', async () => {
    const connected: WorkerHandlers[] = [];
    const inner = new FakeWorker({ onRequest: () => 'error' });
    const worker: WorkerLike = {
      connect: (handlers): void => {
        connected.push(handlers);
        inner.connect(handlers);
      },
      postMessage: (message): void => {
        inner.postMessage(message);
      },
      terminate: (): void => {
        inner.terminate();
      },
    };
    const client = new EngineClient({ createWorker: () => worker });
    await client.load(book(), []).catch(() => undefined);
    expect(connected).toHaveLength(2);
    expect(connected[1]).not.toBe(connected[0]);
  });

  it('a disposed service no longer logs the failures of a client it shared', async () => {
    const engine = new EngineClient({ createWorker: () => new FakeWorker({ onRequest: (_message, index) => (index === 1 ? 'error' : 'host') }) });
    const importer = okImporter();
    const first = new WorkbookService({ engine, importer, readBytes: bytesNow });
    first.dispose();
    const second = new WorkbookService({ engine, importer, readBytes: bytesNow });
    await second.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    await second.runScenario(runB1).catch(() => undefined);
    expect(records()).toEqual([[{ category: 'engine', code: 'worker_error' }]]);
  });
});
