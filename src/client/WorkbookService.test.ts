import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { FormulaEngine } from '../engine/FormulaEngine';
import { pivotTableFinding } from '../model/findings';
import type { Finding } from '../model/findings';
import { describeEngineFailure, describeImportRejection } from '../model/rejections';
import type { EngineFailure } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import { describePartialLoad } from '../model/summary';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker, restoreFailingEngine } from '../testing/fakeWorker';
import type { FakeAction, FakeWorkerOptions } from '../testing/fakeWorker';
import type { WorkerHandlers, WorkerLike } from './channel';
import { boundedBytes } from './boundedBytes';
import type { BytesOutcome, BytesSource } from './boundedBytes';
import { EngineClient, EngineFailureError, ScenarioRejectedError } from './EngineClient';
import { ImportClient } from './ImportClient';
import { WorkbookService } from './WorkbookService';
import type { OpenSource } from './WorkbookService';

const MARKER = 'MARKER-workbook-service-5521';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function book(cells: CellModel[] = [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }], fileName = 'book.xlsx', sheetName = 'Sheet1'): WorkbookModel {
  return { fileName, date1904: false, sheets: [{ name: sheetName, visibility: 'visible', cells }], names: [], externalLinks: [] };
}
const PARTIAL_MODEL = book([num('A1', 1), num('A1048577', 2)]);

const runB1: ScenarioRequest = {
  inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }],
  outputs: [{ sheet: 'Sheet1', address: 'B1' }],
};

// A fake Import_Worker that answers in a microtask with whatever `answer` builds, or never answers
// when it builds undefined.
class FakeImportWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  terminated = false;
  readonly received: { id: number; type: string; bytes: ArrayBuffer; fileName: string }[] = [];
  private readonly answer: (request: { id: number; fileName: string }) => unknown;
  constructor(answer: (request: { id: number; fileName: string }) => unknown) {
    this.answer = answer;
  }
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const request = message as { id: number; type: string; bytes: ArrayBuffer; fileName: string };
    this.received.push(request);
    const answer = this.answer(request);
    if (answer === undefined) return;
    queueMicrotask(() => {
      if (!this.terminated) this.handlers?.message(answer);
    });
  }
  terminate(): void {
    this.terminated = true;
  }
}

function fakeFile(name: string, size = 8, arrayBuffer: () => Promise<ArrayBuffer> = () => Promise.resolve(new ArrayBuffer(size))): File {
  return { name, size, arrayBuffer } as unknown as File;
}
const files = (...list: File[]): OpenSource => ({ kind: 'files', files: list });

interface RigOptions {
  model?: WorkbookModel;
  notices?: Finding[];
  engineOptions?: (generation: number) => FakeWorkerOptions;
  readBytes?: (source: BytesSource) => Promise<BytesOutcome>;
  importAnswer?: (request: { id: number; fileName: string }) => unknown;
  engine?: (create: () => WorkerLike | undefined) => EngineClient;
}

interface Rig {
  service: WorkbookService;
  engineClient: EngineClient;
  engineWorkers: FakeWorker[];
  importWorkers: FakeImportWorker[];
  reads: BytesSource[];
  ctx: { model: WorkbookModel };
}

function rig(options: RigOptions = {}): Rig {
  const engineWorkers: FakeWorker[] = [];
  const importWorkers: FakeImportWorker[] = [];
  const reads: BytesSource[] = [];
  const ctx = { model: options.model ?? book() };
  const createEngine = (): WorkerLike => {
    const worker = new FakeWorker(options.engineOptions?.(engineWorkers.length + 1) ?? {});
    engineWorkers.push(worker);
    return worker;
  };
  const engineClient = options.engine ? options.engine(createEngine) : new EngineClient({ createWorker: createEngine });
  const importer = new ImportClient({
    createWorker: (): WorkerLike => {
      const worker = new FakeImportWorker(
        options.importAnswer ?? ((request): unknown => ({ id: request.id, type: 'imported', model: ctx.model, notices: options.notices ?? [] })),
      );
      importWorkers.push(worker);
      return worker;
    },
  });
  const readBytes =
    options.readBytes ??
    ((source: BytesSource): Promise<BytesOutcome> => {
      reads.push(source);
      return Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) });
    });
  const service = new WorkbookService({ engine: engineClient, importer, readBytes });
  return { service, engineClient, engineWorkers, importWorkers, reads, ctx };
}

let errorSpy: MockInstance;
let otherSpies: MockInstance[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  otherSpies = CONSOLE_WRITERS.filter((name) => name !== 'error').map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  for (const spy of otherSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  errorSpy.mockRestore();
  vi.useRealTimers();
});

// The records the console received, as the one object each call wrote.
function records(): unknown[] {
  return errorSpy.mock.calls.map((call) => call[0] as unknown);
}

describe('WorkbookService: one path for files and samples', () => {
  it('a dropped file and a picked file both reach open and load, with the import notices passed unchanged', async () => {
    const notice = pivotTableFinding('Sheet1');
    const { service, engineWorkers, importWorkers } = rig({ notices: [notice] });
    await service.open(files(fakeFile('dropped.xlsx')));
    expect(importWorkers[0]?.received[0]?.fileName).toBe('dropped.xlsx');
    expect(engineWorkers[0]?.received[0]).toEqual({ id: 1, type: 'load', model: book(), notices: [notice] });
    expect(service.state.phase).toBe('ready');
    expect(service.state.current?.findings).toEqual([notice]);
    await service.open(files(fakeFile('picked.xlsm')));
    expect(importWorkers[1]?.received[0]?.fileName).toBe('picked.xlsm');
    expect(engineWorkers[0]?.received).toHaveLength(2);
    expect(service.state.phase).toBe('ready');
    expect(service.loading).toBe(false);
  });

  it('CR-1: the loaded workbook holds the model the engine was given', async () => {
    const { service, engineClient, engineWorkers } = rig();
    // PR #42 review round 1, should fix 1: the worker receives a clone, so only the argument of
    // engine.load shows whether the service kept the model or copied it.
    const load = vi.spyOn(engineClient, 'load');
    await service.open(files(fakeFile('model.xlsx')));
    const sent = engineWorkers[0]?.received[0] as { model: WorkbookModel } | undefined;
    expect(service.state.current?.model).toEqual(sent?.model);
    expect(service.state.current?.model).toEqual(book());
    expect(load).toHaveBeenCalledTimes(1);
    expect(service.state.current?.model).toBe(load.mock.calls[0]?.[0]);
  });

  // PR #42 review round 1, should fix 2: the recorded sample id is the one whose bytes were
  // fetched, even if the caller changes its source object while the open is pending.
  it('CR-2: records the id of the sample that was fetched, not a later value of the source', async () => {
    const { service, reads } = rig();
    const source: { kind: 'sample'; id: 'commission-basic' | 'findings-tour' } = { kind: 'sample', id: 'commission-basic' };
    const opening = service.open(source);
    source.id = 'findings-tour';
    await opening;
    expect(reads).toEqual([{ kind: 'sample', id: 'commission-basic' }]);
    expect(service.state.current?.sampleId).toBe('commission-basic');
  });

  it('a sample takes the manifest file name and the same import and load path as a file', async () => {
    const { service, reads, importWorkers, engineWorkers } = rig();
    await service.open({ kind: 'sample', id: 'commission-basic' });
    expect(reads).toEqual([{ kind: 'sample', id: 'commission-basic' }]);
    expect(importWorkers).toHaveLength(1);
    expect(importWorkers[0]?.received[0]?.fileName).toBe('commission-basic.xlsx');
    expect(engineWorkers[0]?.received).toHaveLength(1);
    expect(service.state.phase).toBe('ready');
  });

  it('bytes are posted to the importer as the buffer that was read', async () => {
    const buffer = new ArrayBuffer(16);
    const { service, importWorkers } = rig({ readBytes: () => Promise.resolve({ status: 'bytes', bytes: buffer }) });
    await service.open(files(fakeFile('a.xlsx')));
    expect(importWorkers[0]?.received[0]?.bytes).toBe(buffer);
  });

  it('an empty file list is ignored and a second open during a load is ignored', async () => {
    let release: (outcome: BytesOutcome) => void = () => undefined;
    const pending = new Promise<BytesOutcome>((resolve) => {
      release = resolve;
    });
    const calls: BytesSource[] = [];
    const { service, importWorkers } = rig({
      readBytes: (source) => {
        calls.push(source);
        return pending;
      },
    });
    await service.open(files());
    expect(service.state.phase).toBe('empty');
    expect(service.loading).toBe(false);
    const first = service.open(files(fakeFile('a.xlsx')));
    expect(service.loading).toBe(true);
    expect(service.state.phase).toBe('loading');
    await service.open(files(fakeFile('b.xlsx')));
    await service.open({ kind: 'sample', id: 'findings-tour' });
    expect(calls).toHaveLength(1);
    release({ status: 'bytes', bytes: new ArrayBuffer(8) });
    await first;
    expect(importWorkers).toHaveLength(1);
    expect(importWorkers[0]?.received[0]?.fileName).toBe('a.xlsx');
    expect(service.loading).toBe(false);
    expect(service.state.phase).toBe('ready');
  });

  it('notifies subscribers with each state and stops after unsubscribe', async () => {
    const { service } = rig();
    const phases: string[] = [];
    const stop = service.subscribe((state) => phases.push(state.phase));
    await service.open(files(fakeFile('a.xlsx')));
    stop();
    await service.open(files(fakeFile('b.xlsx')));
    expect(phases).toEqual(['loading', 'ready']);
  });
});

describe('WorkbookService: checks before any byte is read', () => {
  it('several files give multiple_files and read nothing', async () => {
    const { service, reads, importWorkers, engineWorkers } = rig();
    await service.open(files(fakeFile('a.xlsx'), fakeFile('b.xlsx'), fakeFile('c.xlsx')));
    expect(service.state.rejection).toEqual({ code: 'multiple_files', count: 3 });
    expect(reads).toHaveLength(0);
    expect(importWorkers).toHaveLength(0);
    expect(engineWorkers).toHaveLength(0);
    expect(service.state.phase).toBe('empty');
    expect(records()).toEqual([]);
  });

  it('a wrong extension gives bad_extension and reads nothing', async () => {
    const { service, reads } = rig();
    await service.open(files(fakeFile('notes.csv')));
    expect(service.state.rejection).toEqual({ code: 'bad_extension', received: '.csv', accepted: ['.xlsx', '.xlsm'] });
    expect(reads).toHaveLength(0);
  });

  it('a file of 10 485 760 bytes is read and one of 10 485 761 bytes is too_large and is not read', async () => {
    const { service, reads } = rig();
    await service.open(files(fakeFile('big.xlsx', 10485761)));
    expect(service.state.rejection).toEqual({ code: 'too_large', bytes: 10485761, limitBytes: 10485760 });
    expect(describeImportRejection(service.state.rejection ?? { code: 'unreadable' })).toContain('10 485 761 bytes');
    expect(reads).toHaveLength(0);
    await service.open(files(fakeFile('edge.xlsx', 10485760)));
    expect(reads).toHaveLength(1);
    expect(service.state.rejection).toBeNull();
    expect(service.state.phase).toBe('ready');
  });
});

describe('WorkbookService: a stopped read or fetch starts nothing', () => {
  const sampleFetch = (impl: (signal: AbortSignal) => Promise<ArrayBuffer>) => (source: BytesSource): Promise<BytesOutcome> =>
    boundedBytes(source, { fetchSample: (_id, signal) => impl(signal) });

  it.each([
    [14999, true],
    [15000, true],
    [15001, false],
  ])('a file that reads in %i ms: kept is %s', async (ms, kept) => {
    const read = (): Promise<ArrayBuffer> => new Promise((resolve) => setTimeout(() => resolve(new ArrayBuffer(8)), ms));
    const { service, importWorkers, engineWorkers } = rig({ readBytes: (source) => boundedBytes(source, { fetchSample: () => Promise.reject(new Error('x')) }) });
    const opened = service.open(files(fakeFile('slow.xlsx', 8, read)));
    await vi.advanceTimersByTimeAsync(ms);
    await opened;
    if (kept) {
      expect(service.state.phase).toBe('ready');
      expect(importWorkers).toHaveLength(1);
      expect(records()).toEqual([]);
    } else {
      expect(service.state.rejection).toEqual({ code: 'read_timeout', step: 'reading the file', limitMs: 15000 });
      expect(service.state.phase).toBe('empty');
      expect(importWorkers).toHaveLength(0);
      expect(engineWorkers).toHaveLength(0);
      expect(records()).toEqual([{ category: 'import', code: 'read_timeout' }]);
    }
  });

  it('a sample fetch that never ends gives fetch_timeout after 15 001 ms, aborts, and starts no import and no load', async () => {
    let aborted = false;
    const { service, importWorkers, engineWorkers } = rig({
      readBytes: sampleFetch((signal) => {
        signal.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise<ArrayBuffer>(() => undefined);
      }),
    });
    const opened = service.open({ kind: 'sample', id: 'findings-tour' });
    await vi.advanceTimersByTimeAsync(15000);
    expect(service.state.phase).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    await opened;
    expect(service.state.rejection).toEqual({ code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 });
    expect(aborted).toBe(true);
    expect(importWorkers).toHaveLength(0);
    expect(engineWorkers).toHaveLength(0);
    expect(records()).toEqual([{ category: 'import', code: 'fetch_timeout' }]);
  });

  it('a failed sample fetch gives fetch_failed, starts nothing and keeps a loaded workbook', async () => {
    let failing = false;
    const { service, importWorkers } = rig({
      readBytes: sampleFetch(() => (failing ? Promise.reject(new Error(MARKER)) : Promise.resolve(new ArrayBuffer(8)))),
    });
    await service.open({ kind: 'sample', id: 'commission-basic' });
    const loaded = service.state.current;
    expect(loaded).not.toBeNull();
    failing = true;
    await service.open({ kind: 'sample', id: 'findings-tour' });
    expect(service.state.rejection).toEqual({ code: 'fetch_failed', step: 'fetching the sample' });
    expect(service.state.current).toBe(loaded);
    expect(service.state.phase).toBe('ready');
    expect(importWorkers).toHaveLength(1);
    expect(records()).toEqual([{ category: 'import', code: 'fetch_failed' }]);
    expect(JSON.stringify([service.state, records()])).not.toContain(MARKER);
  });

  it('a File read that rejects is unreadable, with no marker, and starts no import', async () => {
    const { service, importWorkers } = rig({ readBytes: (source) => boundedBytes(source, { fetchSample: () => Promise.reject(new Error('x')) }) });
    await service.open(files(fakeFile('a.xlsx', 8, () => Promise.reject(new Error(MARKER)))));
    expect(service.state.rejection).toEqual({ code: 'unreadable' });
    expect(importWorkers).toHaveLength(0);
    expect(JSON.stringify([service.state, records()])).not.toContain(MARKER);
  });

  it('late bytes of a stopped read never reach an importer after the file is opened again', async () => {
    const late = (): Promise<ArrayBuffer> => new Promise((resolve) => setTimeout(() => resolve(new ArrayBuffer(8)), 20000));
    const { service, importWorkers, engineWorkers } = rig({ readBytes: (source) => boundedBytes(source, { fetchSample: () => Promise.reject(new Error('x')) }) });
    const first = service.open(files(fakeFile('a.xlsx', 8, late)));
    await vi.advanceTimersByTimeAsync(15001);
    await first;
    expect(service.state.rejection?.code).toBe('read_timeout');
    expect(service.loading).toBe(false);
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state.phase).toBe('ready');
    expect(service.state.rejection).toBeNull();
    const before = service.state;
    await vi.advanceTimersByTimeAsync(10000);
    expect(importWorkers).toHaveLength(1);
    expect(engineWorkers[0]?.received).toHaveLength(1);
    expect(service.state).toBe(before);
  });
});

describe('WorkbookService: rejections and partial loads keep the workbook', () => {
  it('with no workbook an import rejection leaves the empty state with no Findings', async () => {
    const { service, engineWorkers } = rig({
      importAnswer: (request) => ({ id: request.id, type: 'import_rejected', rejection: { code: 'not_workbook' } }),
    });
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state).toEqual({ phase: 'empty', current: null, partialLoad: null, rejection: { code: 'not_workbook' }, engineFailure: null });
    expect(engineWorkers).toHaveLength(0);
  });

  it('an import rejection keeps the loaded workbook and its Findings', async () => {
    const ctx = rig({ notices: [pivotTableFinding('Sheet1')] });
    await ctx.service.open(files(fakeFile('a.xlsx')));
    const loaded = ctx.service.state.current;
    expect(loaded?.findings).toHaveLength(1);
    await ctx.service.open(files(fakeFile('b.csv')));
    expect(ctx.service.state.current).toBe(loaded);
    expect(ctx.service.state.phase).toBe('ready');
    expect(ctx.service.state.rejection?.code).toBe('bad_extension');
  });

  // One service: the workbook loaded before the timed-out import is the one kept (PR #34 review
  // round 1, should fix 2; the earlier version used a second service and could not see it lost).
  it('an import timeout keeps the workbook loaded before in the same service and logs one import record', async () => {
    const ctx = rig({
      importAnswer: (request) => (request.fileName === 'b.xlsx' ? undefined : { id: request.id, type: 'imported', model: book(), notices: [] }),
    });
    await ctx.service.open(files(fakeFile('a.xlsx')));
    const loaded = ctx.service.state.current;
    expect(loaded).not.toBeNull();
    const opened = ctx.service.open(files(fakeFile('b.xlsx')));
    await vi.advanceTimersByTimeAsync(30000);
    expect(ctx.service.state.phase).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    await opened;
    expect(ctx.service.state.rejection).toEqual({ code: 'import_timeout', limitMs: 30000 });
    expect(ctx.service.state.current).toBe(loaded);
    expect(ctx.service.state.phase).toBe('ready');
    expect(records()).toEqual([{ category: 'import', code: 'timeout' }]);
  });

  it('a partial load keeps the workbook, sets the partial-load entry, and the next open clears it', async () => {
    const ctx = rig();
    await ctx.service.open(files(fakeFile('a.xlsx')));
    const loaded = ctx.service.state.current;
    ctx.ctx.model = PARTIAL_MODEL;
    await ctx.service.open(files(fakeFile('b.xlsx')));
    expect(ctx.service.state.current).toBe(loaded);
    expect(ctx.service.state.phase).toBe('ready');
    expect(ctx.service.state.partialLoad).toEqual(describePartialLoad('book.xlsx', [{ name: 'Sheet1', reason: 'out_of_range' }]));
    ctx.ctx.model = book([num('A1', 3)], 'c.xlsx');
    await ctx.service.open(files(fakeFile('c.xlsx')));
    expect(ctx.service.state.partialLoad).toBeNull();
    expect(ctx.service.state.current?.summary.fileName).toBe('c.xlsx');
  });

  it('a partial load with no workbook leaves the empty state with no Findings', async () => {
    const { service } = rig({ model: PARTIAL_MODEL });
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state.phase).toBe('empty');
    expect(service.state.current).toBeNull();
    expect(service.state.partialLoad).not.toBeNull();
  });
});

const EMPTY_AFTER_FAILURE = (failure: EngineFailure) => ({
  phase: 'empty',
  current: null,
  partialLoad: null,
  rejection: null,
  engineFailure: failure,
});

describe('WorkbookService: an engine failure during a load discards everything', () => {
  const faultAnswer = (code: string) => (message: unknown): FakeAction => ({
    respond: { id: (message as { id: number }).id, type: 'fault', fault: { category: 'engine', code } },
  });

  const cases: [string, FakeWorkerOptions, EngineFailure, string][] = [
    ['a worker error', { onRequest: () => 'error' }, { kind: 'worker_error' }, 'worker_error'],
    ['a worker messageerror', { onRequest: () => 'messageerror' }, { kind: 'worker_error' }, 'worker_error'],
    ['a fault load_exception', { engine: new FormulaEngine({ build: () => { throw new Error(MARKER); } }) }, { kind: 'fault', code: 'load_exception' }, 'load_exception'],
    ['a fault out_of_memory', { onRequest: faultAnswer('out_of_memory') }, { kind: 'fault', code: 'out_of_memory' }, 'out_of_memory'],
    // Task 20.10 names these replies too (PR #34 review round 1, should fix 1).
    ['a fault run_exception', { onRequest: faultAnswer('run_exception') }, { kind: 'fault', code: 'run_exception' }, 'run_exception'],
    ['a fault restore_exception', { onRequest: faultAnswer('restore_exception') }, { kind: 'fault', code: 'restore_exception' }, 'restore_exception'],
  ];

  it.each(cases)('%s gives the empty state, the failure and one console record', async (_name, options, failure, code) => {
    const { service } = rig({ engineOptions: () => options, notices: [pivotTableFinding('Sheet1')] });
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state).toEqual(EMPTY_AFTER_FAILURE(failure));
    expect(service.loading).toBe(false);
    expect(records()).toEqual([{ category: 'engine', code }]);
    expect(describeEngineFailure(failure)).not.toContain(MARKER);
    expect(JSON.stringify([service.state, records()])).not.toContain(MARKER);
  });

  // The same failures on a replacement load: the workbook loaded before is discarded too, not kept
  // (PR #34 review round 1, should fix 1). Silence is its own case below, the timeout.
  const second = (action: FakeAction | ((message: unknown) => FakeAction)): FakeWorkerOptions => ({
    onRequest: (message, index) => (index === 1 ? (typeof action === 'function' ? action(message) : action) : 'host'),
  });
  const replacements: [string, FakeWorkerOptions, EngineFailure, string][] = [
    ['a worker error', second('error'), { kind: 'worker_error' }, 'worker_error'],
    ['a worker messageerror', second('messageerror'), { kind: 'worker_error' }, 'worker_error'],
    ...(['load_exception', 'out_of_memory', 'run_exception', 'restore_exception'] as const).map(
      (code): [string, FakeWorkerOptions, EngineFailure, string] => [`a fault ${code}`, second(faultAnswer(code)), { kind: 'fault', code }, code],
    ),
  ];

  it.each(replacements)('%s on a replacement load discards the workbook loaded before', async (_name, options, failure, code) => {
    const { service } = rig({ engineOptions: (g) => (g === 1 ? options : {}), notices: [pivotTableFinding('Sheet1')] });
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state.current?.findings).toHaveLength(1);
    await service.open(files(fakeFile('b.xlsx')));
    expect(service.state).toEqual(EMPTY_AFTER_FAILURE(failure));
    expect(service.loading).toBe(false);
    expect(records()).toEqual([{ category: 'engine', code }]);
  });

  it('a failure after a workbook is loaded discards it, and the next open starts a new worker', async () => {
    const ctx = rig();
    await ctx.service.open(files(fakeFile('a.xlsx')));
    expect(ctx.service.state.current).not.toBeNull();
    // Break the live worker, then open again: the load is sent to the broken worker.
    ctx.engineWorkers[0]?.emitError();
    expect(ctx.service.state).toEqual(EMPTY_AFTER_FAILURE({ kind: 'worker_error' }));
    await ctx.service.open(files(fakeFile('b.xlsx')));
    expect(ctx.service.state.phase).toBe('ready');
    expect(ctx.engineClient.generation).toBe(2);
    expect(ctx.service.state.engineFailure).toBeNull();
  });

  it('no answer within 10 000 ms: 9 999 ms keeps loading, 10 000 ms fails with timeout', async () => {
    const { service } = rig({ engineOptions: () => ({ onRequest: () => 'silent' }) });
    const opened = service.open(files(fakeFile('a.xlsx')));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(9999);
    expect(service.state.phase).toBe('loading');
    expect(service.state.engineFailure).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await opened;
    expect(service.state).toEqual(EMPTY_AFTER_FAILURE({ kind: 'timeout', afterMs: 10000 }));
    expect(records()).toEqual([{ category: 'engine', code: 'timeout' }]);
  });

  it('no Worker in the browser gives the unsupported_browser failure naming Web Workers', async () => {
    const { service } = rig({ engine: () => new EngineClient({ createWorker: () => undefined }) });
    await service.open(files(fakeFile('a.xlsx')));
    const failure: EngineFailure = { kind: 'unsupported_browser', missing: 'Web Workers' };
    expect(service.state).toEqual(EMPTY_AFTER_FAILURE(failure));
    expect(describeEngineFailure(failure)).toContain('Web Workers');
    expect(records()).toEqual([{ category: 'engine', code: 'unsupported_browser' }]);
  });

  it('an unexpected error from the engine client is a worker error and its text goes nowhere', async () => {
    class BrokenEngine extends EngineClient {
      override load(): never {
        throw new Error(MARKER);
      }
    }
    const model = book([{ address: 'A1', kind: 'constant', value: { type: 'text', value: MARKER } }], `${MARKER}.xlsx`, MARKER);
    const { service } = rig({ model, engine: () => new BrokenEngine() });
    await service.open(files(fakeFile(`${MARKER}.xlsx`)));
    expect(service.state).toEqual(EMPTY_AFTER_FAILURE({ kind: 'worker_error' }));
    expect(records()).toEqual([{ category: 'engine', code: 'worker_error' }]);
    expect(JSON.stringify([service.state, records()])).not.toContain(MARKER);
  });
});

describe('WorkbookService: an engine failure during a Scenario_Run discards the workbook and its Findings', () => {
  const runFault = (code: string): FakeWorkerOptions => ({
    onRequest: (message, index) =>
      index === 1
        ? { respond: { id: (message as { id: number }).id, type: 'fault', fault: { category: 'engine', code } } }
        : 'host',
  });

  const cases: [string, (generation: number) => FakeWorkerOptions, EngineFailure, string][] = [
    ['a worker error', (g) => (g === 1 ? { onRequest: (_m, index) => (index === 1 ? 'error' : 'host') } : {}), { kind: 'worker_error' }, 'worker_error'],
    ['a worker termination (an error event, as a real Worker reports it)', (g) => (g === 1 ? { onRequest: (_m, index) => (index === 1 ? 'messageerror' : 'host') } : {}), { kind: 'worker_error' }, 'worker_error'],
    ['a fault run_exception', (g) => (g === 1 ? runFault('run_exception') : {}), { kind: 'fault', code: 'run_exception' }, 'run_exception'],
    ['a fault restore_exception', (g) => (g === 1 ? runFault('restore_exception') : {}), { kind: 'fault', code: 'restore_exception' }, 'restore_exception'],
    ['a restore that throws (end to end, task 20.2)', (g) => (g === 1 ? { engine: restoreFailingEngine('throws') } : {}), { kind: 'fault', code: 'restore_exception' }, 'restore_exception'],
    ['a restore that leaves a cell different (end to end, task 20.2)', (g) => (g === 1 ? { engine: restoreFailingEngine('differs') } : {}), { kind: 'fault', code: 'restore_exception' }, 'restore_exception'],
  ];

  it.each(cases)('%s: empty state, no Findings, the failure recorded, one console record', async (_name, engineOptions, failure, code) => {
    const { service, engineClient } = rig({ engineOptions, notices: [pivotTableFinding('Sheet1')] });
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state.current?.findings).toHaveLength(1);
    const error = await service.runScenario(runB1).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(service.state).toEqual(EMPTY_AFTER_FAILURE(failure));
    expect(records()).toEqual([{ category: 'engine', code }]);
    // The next open starts a new worker and loads again.
    await service.open(files(fakeFile('a.xlsx')));
    expect(engineClient.generation).toBe(2);
    expect(service.state.phase).toBe('ready');
    expect(service.state.engineFailure).toBeNull();
  });

  it('no answer to a run in 10 000 ms: 9 999 ms keeps the workbook, 10 000 ms discards it', async () => {
    const { service } = rig({ engineOptions: () => ({ onRequest: (_m, index) => (index === 1 ? 'silent' : 'host') }), notices: [pivotTableFinding('Sheet1')] });
    await service.open(files(fakeFile('a.xlsx')));
    const run = service.runScenario(runB1).then(
      () => undefined,
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(9999);
    expect(service.state.current).not.toBeNull();
    expect(service.state.engineFailure).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(service.state).toEqual(EMPTY_AFTER_FAILURE({ kind: 'timeout', afterMs: 10000 }));
    expect(records()).toEqual([{ category: 'engine', code: 'timeout' }]);
  });

  it('a successful run keeps the workbook and writes nothing to the console', async () => {
    const { service } = rig();
    await service.open(files(fakeFile('a.xlsx')));
    const outcome = await service.runScenario(runB1);
    expect(outcome.results).toEqual([{ kind: 'value', value: 6 }]);
    expect(service.state.phase).toBe('ready');
    expect(records()).toEqual([]);
  });
});

// Rules-check CR-3. Already covered by spec 1 tests, so not repeated here: no_workbook after
// dispose (app.round1.test.tsx, should fix 1), no_workbook after unsupported_browser
// (clients.round2.test.ts, blocking 3), and the discard rule on a failed run (the describe above).
describe('WorkbookService: runScenario uses the one engine client (rules-check CR-3)', () => {
  it('a run reaches the client that open loaded into: one worker, one load, one run', async () => {
    const { service, engineClient, engineWorkers } = rig();
    await service.open(files(fakeFile('a.xlsx')));
    const runB2: ScenarioRequest = { inputs: [{ sheet: 'Sheet1', address: 'A1', value: 7 }], outputs: runB1.outputs };
    await service.runScenario(runB1);
    await service.runScenario(runB2);
    expect(engineWorkers).toHaveLength(1);
    expect(engineClient.generation).toBe(1);
    expect(service.state.phase).toBe('ready');
    // PR #42 review round 1, should fix 3: each run reaches the one worker with its own request,
    // so a cached or dropped run would fail here.
    const sent = (engineWorkers[0]?.received ?? []) as { type: string; request?: ScenarioRequest }[];
    expect(sent.map((m) => m.type)).toEqual(['load', 'run', 'run']);
    expect(sent.slice(1).map((m) => m.request)).toEqual([runB1, runB2]);
  });

  it('a scenario the engine rejects rejects with ScenarioRejectedError and keeps the workbook', async () => {
    const { service, engineClient, engineWorkers } = rig({ notices: [pivotTableFinding('Sheet1')] });
    await service.open(files(fakeFile('a.xlsx')));
    const before = service.state.current;
    const bad: ScenarioRequest = { inputs: [{ sheet: 'Nope', address: 'A1', value: 1 }], outputs: [] };
    const error = await service.runScenario(bad).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ScenarioRejectedError);
    expect((error as ScenarioRejectedError).rejection.code).toBe('invalid_request');
    expect(service.state.current).toBe(before);
    expect(service.state.engineFailure).toBeNull();
    expect(engineWorkers).toHaveLength(1);
    expect(engineClient.generation).toBe(1);
    expect(records()).toEqual([]);
  });

  it('an engine failure during a run rejects with EngineFailureError and the next open starts a new worker', async () => {
    const { service, engineClient, engineWorkers } = rig({
      engineOptions: (g) => (g === 1 ? { onRequest: (_m, index) => (index === 1 ? 'error' : 'host') } : {}),
    });
    await service.open(files(fakeFile('a.xlsx')));
    const error = await service.runScenario(runB1).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(EngineFailureError);
    expect(service.state.current).toBeNull();
    await service.open(files(fakeFile('a.xlsx')));
    expect(engineWorkers).toHaveLength(2);
    expect(engineClient.generation).toBe(2);
  });
});

describe('WorkbookService: the loaded sample id (rules-check CR-2)', () => {
  const sample = (id: 'commission-basic' | 'findings-tour'): OpenSource => ({ kind: 'sample', id });

  it('a sample open sets the id', async () => {
    const { service } = rig();
    await service.open(sample('commission-basic'));
    expect(service.state.current?.sampleId).toBe('commission-basic');
  });

  it('a file open leaves the id absent', async () => {
    const { service } = rig();
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state.current).not.toBeNull();
    expect(service.state.current !== null && 'sampleId' in service.state.current).toBe(false);
  });

  it('a file with the same name and bytes as a sample leaves the id absent', async () => {
    const { service } = rig();
    await service.open(files(fakeFile('commission-basic.xlsx')));
    expect(service.state.current).not.toBeNull();
    expect(service.state.current?.sampleId).toBeUndefined();
  });

  it('a rejected open keeps the previous id and the same object', async () => {
    const { service } = rig();
    await service.open(sample('findings-tour'));
    const before = service.state.current;
    await service.open(files(fakeFile('notes.txt')));
    expect(service.state.rejection).not.toBeNull();
    expect(service.state.current).toBe(before);
    expect(service.state.current?.sampleId).toBe('findings-tour');
  });

  it('a partial open keeps the previous id and the same object', async () => {
    const { service, ctx } = rig();
    await service.open(sample('findings-tour'));
    const before = service.state.current;
    ctx.model = PARTIAL_MODEL;
    await service.open(files(fakeFile('big.xlsx')));
    expect(service.state.partialLoad).not.toBeNull();
    expect(service.state.current).toBe(before);
    expect(service.state.current?.sampleId).toBe('findings-tour');
  });

  it('a new load replaces the id: sample, then another sample, then a file', async () => {
    const { service } = rig();
    await service.open(sample('commission-basic'));
    expect(service.state.current?.sampleId).toBe('commission-basic');
    await service.open(sample('findings-tour'));
    expect(service.state.current?.sampleId).toBe('findings-tour');
    await service.open(files(fakeFile('a.xlsx')));
    expect(service.state.current).not.toBeNull();
    expect(service.state.current?.sampleId).toBeUndefined();
  });
});
