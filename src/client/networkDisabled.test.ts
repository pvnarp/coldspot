import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { FormulaEngine } from '../engine/FormulaEngine';
import { describeEngineFailure, describeImportRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { attachImportHost } from '../worker/importHost';
import type { ImportPort } from '../worker/importHost';
import { DISABLED_NETWORK_APIS, installLockdown, NetworkDisabledError } from '../worker/lockdown';
import type { WorkerHandlers, WorkerLike } from './channel';
import type { BytesOutcome } from './boundedBytes';
import { EngineClient } from './EngineClient';
import { ImportClient } from './ImportClient';
import type { WorkbookState } from './workbookState';
import { WorkbookService } from './WorkbookService';

// Task 20.12: a call to a Disabled_Network_API that nothing catches, in the Engine_Worker or the
// Import_Worker, is handled like any other error (5.6, 16.5, 16.6, 16.8). The workers are the real
// hosts (host.ts and importHost.ts) behind in-process fake workers, the client and the service are
// the real ones, and the console is spied on.
//
// Limits: the in-process fake proves the hosts, the clients and the service, not a browser's
// Worker. It does not prove that no Workbook_Data left the browser (that rests on task 22.5, the
// source scan, the import graph test, the browser tests and review). The Import_Worker's
// `importWorkbook` is replaced by a stand-in that throws, so the real parser is not run here.

const MARKER = 'MARKER-network-disabled-8841';
const GENERIC_ENGINE_TEXT = 'The engine stopped because of an internal fault. Open the file again.';
const UNREADABLE_TEXT = 'The file could not be read.';

type Callable = (...args: unknown[]) => unknown;

// What the stand-in importWorkbook does for the next request.
const importBehavior = vi.hoisted(() => ({ run: (): unknown => undefined }));
vi.mock('../import/importWorkbook', () => ({
  importWorkbook: (): unknown => importBehavior.run(),
}));

function text(address: string, value: string): CellModel {
  return { address, kind: 'constant', value: { type: 'text', value } };
}
function marked(): WorkbookModel {
  return {
    fileName: `${MARKER}.xlsx`,
    date1904: false,
    sheets: [
      {
        name: `${MARKER}-sheet`,
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
          { address: 'B1', kind: 'formula', formula: 'A1+1' },
          text('C1', MARKER),
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
}
const RUN: ScenarioRequest = {
  inputs: [{ sheet: `${MARKER}-sheet`, address: 'A1', value: 5 }],
  outputs: [{ sheet: `${MARKER}-sheet`, address: 'B1' }],
};

// The error that code in a worker gets from the real lockdown, with marker text passed as the
// arguments. The error's own message is then overwritten to hold the marker, as library text
// could: the hosts must not read it.
function disabledError(api: string): Error {
  const scope = {};
  installLockdown(scope);
  try {
    (Reflect.get(scope, api) as Callable)(MARKER, { body: MARKER });
  } catch (error) {
    if (error instanceof NetworkDisabledError) {
      error.message = `${api} ${MARKER}`;
      return error;
    }
  }
  throw new Error('the lockdown did not throw a NetworkDisabledError');
}

// An engine whose load or run calls a Disabled_Network_API, as library code would.
class NetworkEngine extends FormulaEngine {
  private readonly failOn: 'load' | 'run';
  private readonly api: string;
  constructor(failOn: 'load' | 'run', api: string) {
    super();
    this.failOn = failOn;
    this.api = api;
  }
  override load(...args: Parameters<FormulaEngine['load']>): ReturnType<FormulaEngine['load']> {
    if (this.failOn === 'load') throw disabledError(this.api);
    return super.load(...args);
  }
  override run(...args: Parameters<FormulaEngine['run']>): ReturnType<FormulaEngine['run']> {
    if (this.failOn === 'run') throw disabledError(this.api);
    return super.run(...args);
  }
}

// An Import_Worker that runs importHost.ts in process. `error` makes it emit a worker `error`
// event instead of answering, as an uncaught error at its top level does.
class HostedImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  private terminated = false;
  private readonly mode: 'host' | 'error';
  private readonly port: ImportPort;
  constructor(mode: 'host' | 'error') {
    this.mode = mode;
    this.port = {
      onmessage: null,
      postMessage: (message): void => {
        queueMicrotask(() => {
          if (!this.terminated) this.handlers?.message(message);
        });
      },
    };
    attachImportHost(this.port);
  }
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    if (this.mode === 'error') {
      queueMicrotask(() => this.handlers?.error());
      return;
    }
    this.port.onmessage?.({ data: message });
  }
  terminate(): void {
    this.terminated = true;
  }
}

function markedFile(): File {
  return { name: `${MARKER}.xlsx`, size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
}

interface Rig {
  service: WorkbookService;
  engineWorkers: FakeWorker[];
}

function rig(options: { engine?: FormulaEngine; engineOnRequest?: 'error'; importer?: 'host' | 'error' }): Rig {
  const engineWorkers: FakeWorker[] = [];
  const engineClient = new EngineClient({
    createWorker: (): WorkerLike => {
      const worker = new FakeWorker({
        engine: options.engine ?? new FormulaEngine(),
        onRequest: () => options.engineOnRequest ?? 'host',
      });
      engineWorkers.push(worker);
      return worker;
    },
  });
  const importer = new ImportClient({ createWorker: (): WorkerLike => new HostedImportWorker(options.importer ?? 'host') });
  const readBytes = (): Promise<BytesOutcome> => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) });
  return { service: new WorkbookService({ engine: engineClient, importer, readBytes }), engineWorkers };
}

let errorSpy: MockInstance;
let otherSpies: MockInstance[] = [];
let sent: string[] = [];
beforeEach(() => {
  importBehavior.run = (): unknown => ({ ok: true, model: marked(), notices: [] });
  sent = [];
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  otherSpies = CONSOLE_WRITERS.filter((name) => name !== 'error').map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
  // Recorders for everything that could send: a call to any of them is a request.
  for (const api of ['fetch', 'XMLHttpRequest', 'WebSocket']) {
    vi.stubGlobal(
      api,
      function recorder(): void {
        sent.push(api);
      },
    );
  }
  vi.stubGlobal('navigator', {
    sendBeacon: (): boolean => {
      sent.push('sendBeacon');
      return true;
    },
  });
});
afterEach(() => {
  for (const spy of otherSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  errorSpy.mockRestore();
  vi.unstubAllGlobals();
});

// Every argument of every call, so a second argument such as error text is seen (PR #34 review
// round 1, should fix 7).
function records(): unknown[][] {
  return errorSpy.mock.calls.map((call) => [...call] as unknown[]);
}

// The text the page shows for a state: the engine failure text and the import rejection text. This
// is what the failure banner and the rejection notice render from.
function visibleText(state: WorkbookState): string[] {
  const lines: string[] = [];
  if (state.engineFailure !== null) lines.push(describeEngineFailure(state.engineFailure));
  if (state.rejection !== null) lines.push(describeImportRejection(state.rejection));
  return lines;
}

// Everything the claims of 20.12 say about what the page did, in one place.
function expectHandledLikeAnyError(service: WorkbookService, record: { category: string; code: string }, shown: string): void {
  // Exactly one console record, with exactly two keys, and nothing on any other console writer.
  expect(records()).toEqual([[record]]);
  expect(Object.keys(records()[0]?.[0] as object).sort()).toEqual(['category', 'code']);
  // The one generic message, and nothing that names the call, the API or a marker.
  expect(visibleText(service.state)).toEqual([shown]);
  expect(service.state.current).toBeNull();
  expect(service.state.partialLoad).toBeNull();
  const everything = JSON.stringify({ state: service.state, records: records(), shown: visibleText(service.state) });
  expect(everything).not.toContain(MARKER);
  for (const api of DISABLED_NETWORK_APIS) expect(visibleText(service.state).join(' ')).not.toContain(api);
  expect(visibleText(service.state).join(' ')).not.toMatch(/disabled|network|marker/i);
  // Nothing was sent, and the service added no alert, report or block of its own.
  expect(sent).toEqual([]);
}

describe('network_disabled: Engine_Worker', () => {
  it.each(DISABLED_NETWORK_APIS)('an uncaught %s call during a load is a network_disabled fault with one record and the generic text', async (api) => {
    const { service } = rig({ engine: new NetworkEngine('load', api) });
    await service.open({ kind: 'files', files: [markedFile()] });
    expect(service.state.engineFailure).toEqual({ kind: 'fault', code: 'network_disabled' });
    expect(service.state.phase).toBe('empty');
    expectHandledLikeAnyError(service, { category: 'engine', code: 'network_disabled' }, GENERIC_ENGINE_TEXT);
  });

  it('the worker that answered the fault is terminated, and only one was made', async () => {
    const { service, engineWorkers } = rig({ engine: new NetworkEngine('load', 'fetch') });
    await service.open({ kind: 'files', files: [markedFile()] });
    expect(engineWorkers).toHaveLength(1);
    expect(engineWorkers[0]?.terminated).toBe(true);
  });

  it('an uncaught call during a Scenario_Run discards the workbook, with the same record and text', async () => {
    const { service } = rig({ engine: new NetworkEngine('run', 'WebSocket') });
    await service.open({ kind: 'files', files: [markedFile()] });
    expect(service.state.phase).toBe('ready');
    expect(records()).toEqual([]);
    await expect(service.runScenario(RUN)).rejects.toMatchObject({ failure: { kind: 'fault', code: 'network_disabled' } });
    expect(service.state.engineFailure).toEqual({ kind: 'fault', code: 'network_disabled' });
    expectHandledLikeAnyError(service, { category: 'engine', code: 'network_disabled' }, GENERIC_ENGINE_TEXT);
  });

  it('a call at the top level of the worker, outside a request, is a worker error with one record and the same text', async () => {
    const { service } = rig({ engineOnRequest: 'error' });
    await service.open({ kind: 'files', files: [markedFile()] });
    expect(service.state.engineFailure).toEqual({ kind: 'worker_error' });
    expectHandledLikeAnyError(service, { category: 'engine', code: 'worker_error' }, GENERIC_ENGINE_TEXT);
  });
});

describe('network_disabled: Import_Worker', () => {
  it.each(DISABLED_NETWORK_APIS)('an uncaught %s call during an import is an import network_disabled record and the unreadable text', async (api) => {
    importBehavior.run = (): never => {
      throw disabledError(api);
    };
    const { service, engineWorkers } = rig({});
    await service.open({ kind: 'files', files: [markedFile()] });
    // An Import_Worker failure is an unreadable rejection, not an engine failure (3.8): no engine
    // worker was made and no workbook was loaded.
    expect(service.state.rejection).toEqual({ code: 'unreadable' });
    expect(service.state.engineFailure).toBeNull();
    expect(engineWorkers).toHaveLength(0);
    expectHandledLikeAnyError(service, { category: 'import', code: 'network_disabled' }, UNREADABLE_TEXT);
  });

  it('a call at the top level of the worker, outside a request, is an unreadable rejection with one import record', async () => {
    const { service } = rig({ importer: 'error' });
    await service.open({ kind: 'files', files: [markedFile()] });
    expect(service.state.rejection).toEqual({ code: 'unreadable' });
    expectHandledLikeAnyError(service, { category: 'import', code: 'worker_error' }, UNREADABLE_TEXT);
  });

  it('a network_disabled import failure keeps a workbook that was already loaded', async () => {
    const { service } = rig({});
    await service.open({ kind: 'files', files: [markedFile()] });
    expect(service.state.phase).toBe('ready');
    importBehavior.run = (): never => {
      throw disabledError('fetch');
    };
    await service.open({ kind: 'files', files: [markedFile()] });
    expect(service.state.phase).toBe('ready');
    expect(service.state.current).not.toBeNull();
    expect(service.state.rejection).toEqual({ code: 'unreadable' });
    expect(records()).toEqual([[{ category: 'import', code: 'network_disabled' }]]);
    expect(sent).toEqual([]);
  });
});
