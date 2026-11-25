import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { ScenarioRejectedError } from '../engine/validateRequest';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { boundedBytes } from './boundedBytes';
import type { BytesOutcome } from './boundedBytes';
import { Channel, RequestIds } from './channel';
import type { Timer, WorkerHandlers, WorkerLike } from './channel';
import { EngineClient } from './EngineClient';
import { ImportClient } from './ImportClient';
import type { WorkbookState } from './workbookState';
import { WorkbookService } from './WorkbookService';

// PR #34 review round 2 (Codex, head aab17f7, scoped to the round 1 blocking fixes): one test per
// finding, each shown to fail before its fix. Owner decision 2026-11-25, "Fix the group 20 review,
// models included".

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function book(fileName = 'book.xlsx'): WorkbookModel {
  const cells: CellModel[] = [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }];
  return { fileName, date1904: false, sheets: [{ name: 'Sheet1', visibility: 'visible', cells }], names: [], externalLinks: [] };
}
const runB1: ScenarioRequest = { inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }], outputs: [{ sheet: 'Sheet1', address: 'B1' }] };

function fakeFile(name: string, arrayBuffer: () => Promise<ArrayBuffer> = () => Promise.resolve(new ArrayBuffer(8))): File {
  return { name, size: 8, arrayBuffer } as unknown as File;
}
const bytesNow = (): Promise<BytesOutcome> => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) });

function manualTimer(): { clock: { t: number }; timer: Timer } {
  const clock = { t: 0 };
  return { clock, timer: { set: () => ({}), clear: () => undefined, now: () => clock.t } };
}

// An Import_Worker that answers when the test says so.
class HeldImportWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  request: { id: number; fileName: string } | undefined;
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    this.request = message as { id: number; fileName: string };
  }
  terminate(): void {
    // The test delivers the answer itself.
  }
  answer(): void {
    const request = this.request;
    if (request !== undefined) this.handlers?.message({ id: request.id, type: 'imported', model: book(request.fileName), notices: [] });
  }
}

// An importer whose worker answers in a microtask with a workbook named after the file.
function okImporter(): ImportClient {
  return new ImportClient({
    createWorker: (): WorkerLike => {
      const worker = new HeldImportWorker();
      const post = worker.postMessage.bind(worker);
      worker.postMessage = (message): void => {
        post(message);
        queueMicrotask(() => {
          worker.answer();
        });
      };
      return worker;
    },
  });
}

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

describe('blocking 1: a queued run that fails after the load answers', () => {
  it('the load outcome does not bring back a workbook whose engine stopped', async () => {
    // The run is queued behind the load; posting it throws as soon as the load answers.
    class QueuingEngine extends EngineClient {
      override load(...args: Parameters<EngineClient['load']>): ReturnType<EngineClient['load']> {
        const loaded = super.load(...args);
        void this.runScenario(runB1).catch(() => undefined);
        return loaded;
      }
    }
    const engine = new QueuingEngine({ createWorker: () => new FakeWorker({ onRequest: (_message, index) => (index === 1 ? 'throw' : 'host') }) });
    const service = new WorkbookService({ engine, importer: okImporter(), readBytes: bytesNow });
    await service.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    expect(service.state.current).toBeNull();
    expect(service.state.engineFailure).toEqual({ kind: 'worker_error' });
    expect(service.loading).toBe(false);
    expect(records()).toEqual([[{ category: 'engine', code: 'worker_error' }]]);
  });
});

describe('blocking 2: fractional milliseconds past a limit', () => {
  it('an import answer read at 30 000.5 ms is import_timeout', async () => {
    const { clock, timer } = manualTimer();
    const worker = new HeldImportWorker();
    const client = new ImportClient({ createWorker: () => worker, timer });
    const result = client.importBytes(new ArrayBuffer(8), 'book.xlsx');
    clock.t = 30_000.5;
    worker.answer();
    expect(await result).toEqual({ ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } });
  });

  it('a read handled at 15 000.5 ms is a stop', async () => {
    const { clock, timer } = manualTimer();
    let finish: (bytes: ArrayBuffer) => void = () => undefined;
    const read = boundedBytes(
      { kind: 'file', file: fakeFile('a.xlsx', () => new Promise<ArrayBuffer>((resolve) => (finish = resolve))) },
      { fetchSample: () => Promise.reject(new Error('unused')), timer },
    );
    clock.t = 15_000.5;
    finish(new ArrayBuffer(8));
    expect(await read).toEqual({ status: 'stopped', rejection: { code: 'read_timeout', step: 'reading the file', limitMs: 15000 } });
  });

  it('an engine answer read at 9 999.5 ms is kept', async () => {
    const { clock, timer } = manualTimer();
    let worker: FakeWorker | undefined;
    const client = new EngineClient({
      createWorker: (): WorkerLike => {
        worker = new FakeWorker({ onRequest: () => 'hold' });
        return worker;
      },
      timer,
    });
    const outcome = client.load(book(), []);
    clock.t = 9_999.5;
    worker?.release();
    expect(await outcome).toMatchObject({ status: 'loaded' });
  });
});

describe('blocking 3: a run after the service found no Web Workers', () => {
  it('is no_workbook, tries no worker and writes no second record', async () => {
    let engineFactoryCalls = 0;
    const service = new WorkbookService({
      engine: new EngineClient({
        createWorker: () => {
          engineFactoryCalls += 1;
          return undefined;
        },
      }),
      importer: new ImportClient({ createWorker: () => undefined }),
      readBytes: bytesNow,
    });
    await service.open({ kind: 'files', files: [fakeFile('book.xlsx')] });
    const error: unknown = await service.runScenario(runB1).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ScenarioRejectedError);
    expect((error as ScenarioRejectedError).rejection).toEqual({ code: 'no_workbook' });
    expect(engineFactoryCalls).toBe(0);
    expect(service.state.engineFailure).toEqual({ kind: 'unsupported_browser', missing: 'Web Workers' });
    expect(records()).toEqual([[{ category: 'engine', code: 'unsupported_browser' }]]);
  });
});

describe('blocking 4: a subscriber that opens again', () => {
  it('every subscriber still receives the end state of the first open', async () => {
    const service = new WorkbookService({ engine: new EngineClient({ createWorker: () => new FakeWorker() }), importer: okImporter(), readBytes: bytesNow });
    let second: Promise<void> | undefined;
    service.subscribe((state) => {
      if (state.current?.summary.fileName === 'a.xlsx' && second === undefined) {
        second = service.open({ kind: 'files', files: [fakeFile('b.xlsx')] });
      }
    });
    const seen: WorkbookState[] = [];
    service.subscribe((state) => seen.push(state));
    await service.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    await second;
    expect(seen.some((state) => state.phase === 'ready' && state.current?.summary.fileName === 'a.xlsx')).toBe(true);
    expect(seen.at(-1)?.current?.summary.fileName).toBe('b.xlsx');
  });
});

describe('should fix 1: a service disposed during an open', () => {
  it('loads nothing into an engine it shared, and changes nothing for the next service', async () => {
    const engineWorker = new FakeWorker();
    const engine = new EngineClient({ createWorker: () => engineWorker });
    const importer = okImporter();
    let finish: (bytes: ArrayBuffer) => void = () => undefined;
    const first = new WorkbookService({ engine, importer });
    const firstOpen = first.open({ kind: 'files', files: [fakeFile('a.xlsx', () => new Promise<ArrayBuffer>((resolve) => (finish = resolve)))] });
    first.dispose();
    const second = new WorkbookService({ engine, importer });
    await second.open({ kind: 'files', files: [fakeFile('b.xlsx')] });
    finish(new ArrayBuffer(8));
    await firstOpen;
    const loads = engineWorker.received.filter((message) => (message as { type: string }).type === 'load');
    expect(loads).toHaveLength(1);
    expect(second.state.current?.summary.fileName).toBe('b.xlsx');
  });
});

describe('should fix 2: a request builder that throws', () => {
  it('fails the channel and rejects the request instead of leaving it pending', async () => {
    const failures: string[] = [];
    const worker = new FakeWorker();
    const channel = new Channel<string>(worker, {
      timer: { set: () => ({}), clear: () => undefined },
      timeoutMs: 1000,
      ids: new RequestIds(),
      failures: { error: 'error', messageerror: 'messageerror', timeout: 'timeout', send: 'send' },
      failureOf: () => undefined,
      unmatchedFailureOf: () => undefined,
      toError: (failure) => new Error(failure),
      onFailure: (failure) => failures.push(failure),
    });
    const outcome = channel
      .send(() => {
        throw new Error('builder');
      })
      .then(
        () => 'resolved',
        (error: unknown) => (error as Error).message,
      );
    expect(await outcome).toBe('send');
    expect(failures).toEqual(['send']);
    expect(worker.received).toHaveLength(0);
  });
});
