import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { importWorkbook as realImportWorkbook } from '../import/importWorkbook';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import type { SampleId } from '../samples/manifest';
import {
  applyDamage,
  arbByteDamage,
  arbNonEmptyBook,
  arbEmptyBook,
  arbNonWorkbookZip,
  arbOlePrefixedBytes,
  arbRandomBytes,
  arbTextBytes,
  arbTruncationFraction,
  arbZipPrefixedBytes,
  buildBook,
} from '../testing/arbBytes';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { FLOOR_SEED } from '../testing/fixedSample';
import { handleImportRequest } from '../worker/importHost';
import type { ImportRequest } from '../worker/protocol';
import type { WorkerHandlers, WorkerLike } from './channel';
import { boundedBytes } from './boundedBytes';
import { EngineClient } from './EngineClient';
import { ImportClient } from './ImportClient';
import { WorkbookService } from './WorkbookService';
import type { OpenSource } from './WorkbookService';
import type { WorkbookState } from './workbookState';

// Property 36 and the example "sample and file are one path" (requirement 2.4). This file runs
// through Vitest in the container (the session is headless); it is not a run in the Kiro IDE.
// Limits: the fetch is a fake that returns the bytes, the Import_Worker is the real import host run
// in process, the Engine_Worker is the real engine host run in process through FakeWorker, and the
// real clock is used with the real 15 000 ms timer, which every case clears by finishing at once.
// This proves that the service treats both sources alike from the byte stage on. It does not prove
// how a browser fetches or reads a file.

const TITLE = 'Property 36: A sample loads exactly as the same bytes opened as a file';

// A counter on the importer: every call of importWorkbook goes through the wrapper.
const importCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('../import/importWorkbook', async (importOriginal) => {
  const original = await importOriginal<{ importWorkbook: typeof realImportWorkbook }>();
  return {
    ...original,
    importWorkbook: (...args: Parameters<typeof realImportWorkbook>): ReturnType<typeof realImportWorkbook> => {
      importCalls.count += 1;
      return original.importWorkbook(...args);
    },
  };
});

// An Import_Worker that runs the real import host in process and answers in a microtask.
class InProcessImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  private terminated = false;
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const answer = handleImportRequest(message as ImportRequest);
    queueMicrotask(() => {
      if (!this.terminated) this.handlers?.message(answer);
    });
  }
  terminate(): void {
    this.terminated = true;
  }
}

interface PathResult {
  readonly state: WorkbookState;
  readonly loadMessages: unknown[];
  readonly records: unknown[];
  readonly importCalls: number;
  readonly loadCalls: number;
}

function copyOf(bytes: Uint8Array): ArrayBuffer {
  return Uint8Array.from(bytes).buffer;
}

let errorSpy: MockInstance;
let otherSpies: MockInstance[] = [];
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  otherSpies = CONSOLE_WRITERS.filter((name) => name !== 'error').map((name) =>
    vi.spyOn(console, name).mockImplementation(() => undefined),
  );
});
afterEach(() => {
  for (const spy of otherSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  errorSpy.mockRestore();
});

// Opens `bytes` as a bundled sample (fake fetch) or as a dropped file of the same name, through the
// real service, and returns what the page would hold plus what each stage received.
async function openPath(kind: 'sample' | 'file', id: SampleId, bytes: Uint8Array): Promise<PathResult> {
  const fileName = SAMPLE_WORKBOOKS.find((sample) => sample.id === id)?.fileName ?? '';
  const engineWorkers: FakeWorker[] = [];
  const engine = new EngineClient({
    createWorker: (): WorkerLike => {
      const worker = new FakeWorker();
      engineWorkers.push(worker);
      return worker;
    },
  });
  const loadSpy = vi.spyOn(engine, 'load');
  const importer = new ImportClient({ createWorker: (): WorkerLike => new InProcessImportWorker() });
  const service = new WorkbookService({
    engine,
    importer,
    readBytes: (source) => boundedBytes(source, { fetchSample: () => Promise.resolve(copyOf(bytes)) }),
  });
  errorSpy.mockClear();
  importCalls.count = 0;
  const source: OpenSource =
    kind === 'sample'
      ? { kind: 'sample', id }
      : {
          kind: 'files',
          files: [{ name: fileName, size: bytes.length, arrayBuffer: () => Promise.resolve(copyOf(bytes)) } as unknown as File],
        };
  await service.open(source);
  return {
    state: service.state,
    loadMessages: engineWorkers.flatMap((worker) => worker.received),
    records: errorSpy.mock.calls.map((call) => call[0] as unknown),
    importCalls: importCalls.count,
    loadCalls: loadSpy.mock.calls.length,
  };
}

interface Case {
  readonly id: SampleId;
  readonly bytes: Uint8Array;
}

const arbId: fc.Arbitrary<SampleId> = fc.constantFrom(...SAMPLE_WORKBOOKS.map((sample) => sample.id));

const arbBytes: fc.Arbitrary<Uint8Array> = fc.oneof(
  { arbitrary: arbNonEmptyBook.map(buildBook), weight: 5 },
  arbEmptyBook.map(buildBook),
  fc.tuple(arbNonEmptyBook, arbTruncationFraction).map(([spec, fraction]) => {
    const bytes = buildBook(spec);
    return bytes.slice(0, Math.floor(fraction * bytes.length));
  }),
  fc.tuple(arbNonEmptyBook, arbByteDamage).map(([spec, damage]) => applyDamage(buildBook(spec), damage)),
  arbRandomBytes,
  arbTextBytes,
  arbZipPrefixedBytes,
  arbOlePrefixedBytes,
  arbNonWorkbookZip,
);

const arbCase: fc.Arbitrary<Case> = fc.record({ id: arbId, bytes: arbBytes });

// Both paths hold equal state and the same load message (model and notices) and console records;
// both reach the importer and the engine load the same number of times.
async function expectOnePath(input: Case): Promise<PathResult> {
  const sample = await openPath('sample', input.id, input.bytes);
  const file = await openPath('file', input.id, input.bytes);
  expect(sample.state).toEqual(file.state);
  expect(sample.loadMessages).toEqual(file.loadMessages);
  expect(sample.records).toEqual(file.records);
  expect(sample.importCalls).toBe(file.importCalls);
  expect(sample.loadCalls).toBe(file.loadCalls);
  return file;
}

const EXAMPLE_BOOK = buildBook({
  sheets: [
    {
      name: 'Sheet1',
      cells: [
        { kind: 'number', value: 4 },
        { kind: 'formula', formula: 'A1+1' },
      ],
    },
  ],
});

describe('Property 36: samples and files take one path', () => {
  it('sample and file are one path (2.4)', async () => {
    const sample = await openPath('sample', 'commission-basic', EXAMPLE_BOOK);
    const file = await openPath('file', 'commission-basic', EXAMPLE_BOOK);
    expect(sample.state.phase).toBe('ready');
    expect(sample.state.current?.summary.fileName).toBe('commission-basic.xlsx');
    expect(sample.state).toEqual(file.state);
    // One call of importWorkbook and one EngineClient.load for each source.
    expect(sample.importCalls).toBe(1);
    expect(file.importCalls).toBe(1);
    expect(sample.loadCalls).toBe(1);
    expect(file.loadCalls).toBe(1);
    expect(sample.loadMessages).toEqual(file.loadMessages);
    expect(sample.loadMessages).toHaveLength(1);
  });

  it('the same damaged bytes give the same rejection from both sources, and neither loads the engine', async () => {
    const bytes = Uint8Array.from([1, 2, 3, 4]);
    const sample = await openPath('sample', 'findings-tour', bytes);
    const file = await openPath('file', 'findings-tour', bytes);
    expect(sample.state.phase).toBe('empty');
    expect(sample.state.rejection).not.toBeNull();
    expect(sample.state).toEqual(file.state);
    expect(sample.importCalls).toBe(1);
    expect(file.importCalls).toBe(1);
    expect(sample.loadCalls).toBe(0);
    expect(file.loadCalls).toBe(0);
  });

  it('the fixed-seed sample reaches loads and rejections, whatever the random seed', async () => {
    const cases = fc.sample(arbCase, { seed: FLOOR_SEED, numRuns: 100 });
    let loaded = 0;
    let rejected = 0;
    for (const input of cases) {
      const result = await expectOnePath(input);
      if (result.state.current !== null) loaded += 1;
      if (result.state.rejection !== null) rejected += 1;
    }
    expect(loaded).toBeGreaterThanOrEqual(10);
    expect(rejected).toBeGreaterThanOrEqual(10);
  });

  it('Feature: workbook-import-formula-runner, ' + TITLE, async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async (input) => {
        await expectOnePath(input);
      }),
      {
        numRuns: 100,
        examples: [
          [{ id: 'commission-basic', bytes: EXAMPLE_BOOK }],
          [{ id: 'findings-tour', bytes: Uint8Array.from([0x50, 0x4b, 0x03, 0x04]) }],
        ],
      },
    );
  });
});
