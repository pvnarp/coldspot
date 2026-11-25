import { existsSync, readFileSync } from 'node:fs';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { FormulaEngine } from '../engine/FormulaEngine';
import { importWorkbook as realImportWorkbook } from '../import/importWorkbook';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { FLOOR_SEED } from '../testing/fixedSample';
import { buildZip } from '../testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../testing/xlsxParts';
import { DISABLED_NETWORK_APIS, installLockdown, NetworkDisabledError } from '../worker/lockdown';
import { handleImportRequest } from '../worker/importHost';
import type { FaultCategory, ImportRequest } from '../worker/protocol';
import type { LogCode } from '../log/safeLog';
import { describeEngineFailure, describeImportRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';

// Task 22.5. Property 29 and the example for the verification of 5.3 (5.6).
//
// Where this runs: through Vitest in the container (`docker compose run --rm dev npm test`). The
// session that wrote it was headless, so it was not run in the Kiro IDE.
//
// What it drives: the real WorkbookService, ImportClient, EngineClient, boundedBytes and
// fetchSample, the real import host and the real Engine_Worker host (through FakeWorker), the real
// importer (SheetJS) on a real .xlsx built in memory, and the real engine (HyperFormula). Faults
// are injected at the library boundary: the importer or the engine throws an Error whose text holds
// a marker, as library text could.
//
// Limits: this is a Node test. The "page side" spies are Vitest stubs of the globals `fetch`,
// `XMLHttpRequest` and `WebSocket`, of `navigator.sendBeacon` and of every console writer. The
// workers run in process, so no real Worker, no real network and no browser were involved, and a
// request made by a worker's own global scope is not seen here (the lockdown tests and the browser
// request test cover that). The property does not prove that no Workbook_Data left the browser, and
// it does not replace code review. It is one of the automated parts of the verification that
// requirement 5.6 describes.

// Hoisted switch: when `error` is set, the stand-in importer throws it, as SheetJS could.
const importer = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock('../import/importWorkbook', async (importOriginal) => {
  const original = await importOriginal<{ importWorkbook: typeof realImportWorkbook }>();
  return {
    ...original,
    importWorkbook: (...args: Parameters<typeof realImportWorkbook>): ReturnType<typeof realImportWorkbook> => {
      if (importer.error !== null) throw importer.error;
      return original.importWorkbook(...args);
    },
  };
});

const TITLE = 'Property 29: Workbook data never reaches the network or the console';

const FAULTS = [
  'none',
  'sampleOk',
  'importLibrary',
  'importNetwork',
  'engineLoadLibrary',
  'engineLoadNetwork',
  'engineRunLibrary',
  'engineRunNetwork',
  'engineWorkerError',
  'sampleFetchThrows',
  'sampleNotOk',
] as const;
type Fault = (typeof FAULTS)[number];

interface Case {
  readonly tag: string;
  readonly fault: Fault;
  readonly a1: number;
  readonly input: number;
  // Indexes into FORMULAS: the formulas of the sheet, in order, from A3 down.
  readonly formulas: readonly number[];
}

// Formula templates. `{M}` is the marker, which is also the sheet name and the start of the defined
// name, so the marker sits in a formula's text, in a string literal and in a name.
const FORMULAS: readonly string[] = ['A1+1', '"{M}"&A1', '{M}_n*2', 'IF(A1>0,"{M}",A1)', 'A1/0'];

const arbCase: fc.Arbitrary<Case> = fc.record({
  tag: fc.stringMatching(/^[a-z0-9]{6}$/),
  fault: fc.constantFrom(...FAULTS),
  a1: fc.integer({ min: -1000, max: 1000 }),
  input: fc.integer({ min: -1000, max: 1000 }),
  formulas: fc.uniqueArray(fc.integer({ min: 0, max: FORMULAS.length - 1 }), { minLength: 1, maxLength: FORMULAS.length }),
});

function markerOf(tag: string): string {
  return `Mk_${tag}`;
}
// The text a library error carries. It is not the data marker, so a leak of library text is told
// apart from a leak of workbook content.
function libraryTextOf(tag: string): string {
  return `${markerOf(tag)}-LIBTEXT`;
}

function xmlEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// A real .xlsx, in memory. The marker is in the sheet name, a defined name, a text cell and the
// formulas. (The file name is the marker too, where the case opens a file.)
function workbookBytes(input: Case): Uint8Array {
  const marker = markerOf(input.tag);
  const formulaRows = input.formulas.map((index, position) => {
    const formula = xmlEscape((FORMULAS[index] ?? '').replace(/\{M\}/g, marker));
    return `<row r="${position + 3}"><c r="A${position + 3}"><f>${formula}</f></c></row>`;
  });
  const rows = [
    `<row r="1"><c r="A1"><v>${input.a1}</v></c></row>`,
    `<row r="2"><c r="A2" t="inlineStr"><is><t>${marker}</t></is></c></row>`,
    ...formulaRows,
  ].join('');
  const definedNames = `<definedNames><definedName name="${marker}_n">${marker}!$A$1</definedName></definedNames>`;
  return buildZip(xlsxParts([{ name: marker, xml: worksheetXml(rows) }], { workbookExtra: definedNames }));
}

function scenarioOf(input: Case): ScenarioRequest {
  const marker = markerOf(input.tag);
  return {
    inputs: [{ sheet: marker, address: 'A1', value: input.input }],
    outputs: input.formulas.map((_, position) => ({ sheet: marker, address: `A${position + 3}` })),
  };
}

// The error that code in a worker gets from the real lockdown when it calls a disabled API with
// marker text as the arguments, with its message overwritten to hold library text.
function networkError(text: string): Error {
  const scope = {};
  installLockdown(scope);
  const api = DISABLED_NETWORK_APIS[0] ?? 'fetch';
  try {
    (Reflect.get(scope, api) as (...args: unknown[]) => unknown)(text, { body: text });
  } catch (error) {
    if (error instanceof NetworkDisabledError) {
      error.message = text;
      return error;
    }
  }
  throw new Error('the lockdown did not throw a NetworkDisabledError');
}

// An engine whose load or run throws, as library code could.
class FaultyEngine extends FormulaEngine {
  private readonly on: 'load' | 'run';
  private readonly make: () => Error;
  constructor(on: 'load' | 'run', make: () => Error) {
    super();
    this.on = on;
    this.make = make;
  }
  override load(...args: Parameters<FormulaEngine['load']>): ReturnType<FormulaEngine['load']> {
    if (this.on === 'load') throw this.make();
    return super.load(...args);
  }
  override run(...args: Parameters<FormulaEngine['run']>): ReturnType<FormulaEngine['run']> {
    if (this.on === 'run') throw this.make();
    return super.run(...args);
  }
}

// An Import_Worker that runs the real import host in process.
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

// What the fault should write on the console, from the Error Handling table of the design: one
// record of a category and a code, and nothing for a run with no fault. This is written from the
// table, not from the code.
function expectedRecords(fault: Fault): { category: FaultCategory; code: LogCode }[] {
  switch (fault) {
    case 'none':
    case 'sampleOk':
      return [];
    case 'importLibrary':
      return [{ category: 'import', code: 'load_exception' }];
    case 'importNetwork':
      return [{ category: 'import', code: 'network_disabled' }];
    case 'engineLoadLibrary':
      return [{ category: 'engine', code: 'load_exception' }];
    case 'engineLoadNetwork':
    case 'engineRunNetwork':
      return [{ category: 'engine', code: 'network_disabled' }];
    case 'engineRunLibrary':
      return [{ category: 'engine', code: 'run_exception' }];
    case 'engineWorkerError':
      return [{ category: 'engine', code: 'worker_error' }];
    case 'sampleFetchThrows':
    case 'sampleNotOk':
      return [{ category: 'import', code: 'fetch_failed' }];
  }
}

const isSample = (fault: Fault): boolean => fault === 'sampleOk' || fault === 'sampleFetchThrows' || fault === 'sampleNotOk';
const SAMPLE = SAMPLE_WORKBOOKS[0];

// The sinks, as the page sees them. Each call is kept with its arguments, so a marker in a URL, a
// header or a body is found.
interface Sinks {
  fetchCalls: unknown[][];
  xhrCalls: unknown[][];
  webSocketCalls: unknown[][];
  beaconCalls: unknown[][];
}

let sinks: Sinks;
let consoleSpies: Map<string, MockInstance>;
let fetchBehavior: () => Promise<unknown>;

beforeEach(() => {
  importer.error = null;
  sinks = { fetchCalls: [], xhrCalls: [], webSocketCalls: [], beaconCalls: [] };
  fetchBehavior = (): Promise<unknown> => Promise.reject(new Error('no fetch expected'));
  consoleSpies = new Map(CONSOLE_WRITERS.map((name) => [name, vi.spyOn(console, name).mockImplementation(() => undefined)]));
  vi.stubGlobal('fetch', (...args: unknown[]): Promise<unknown> => {
    sinks.fetchCalls.push(args);
    return fetchBehavior();
  });
  vi.stubGlobal('XMLHttpRequest', function recorder(...args: unknown[]): void {
    sinks.xhrCalls.push(args);
  });
  vi.stubGlobal('WebSocket', function recorder(...args: unknown[]): void {
    sinks.webSocketCalls.push(args);
  });
  vi.stubGlobal('navigator', {
    sendBeacon: (...args: unknown[]): boolean => {
      sinks.beaconCalls.push(args);
      return true;
    },
  });
});
afterEach(() => {
  for (const spy of consoleSpies.values()) spy.mockRestore();
  vi.unstubAllGlobals();
});

// Every argument of a call as text: errors with their name, message and stack, so library text in an
// error object is seen too.
function textOf(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown): unknown => {
    if (item instanceof Error) return { name: item.name, message: item.message, stack: item.stack };
    if (typeof item === 'function') return String(item);
    if (item instanceof ArrayBuffer) return `ArrayBuffer(${item.byteLength})`;
    return item;
  });
}

interface Observed {
  readonly state: unknown;
  readonly phase: string;
  readonly ranScenario: boolean;
  readonly pageText: string;
}

async function runCase(input: Case): Promise<Observed> {
  const marker = markerOf(input.tag);
  const libraryText = libraryTextOf(input.tag);
  const bytes = workbookBytes(input);
  const copy = (): ArrayBuffer => Uint8Array.from(bytes).buffer;
  for (const spy of consoleSpies.values()) spy.mockClear();
  sinks.fetchCalls.length = 0;
  sinks.xhrCalls.length = 0;
  sinks.webSocketCalls.length = 0;
  sinks.beaconCalls.length = 0;

  importer.error =
    input.fault === 'importLibrary' ? new Error(libraryText) : input.fault === 'importNetwork' ? networkError(libraryText) : null;
  if (input.fault === 'sampleOk') fetchBehavior = (): Promise<unknown> => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(copy()) });
  if (input.fault === 'sampleNotOk') fetchBehavior = (): Promise<unknown> => Promise.resolve({ ok: false, statusText: libraryText });
  if (input.fault === 'sampleFetchThrows') fetchBehavior = (): Promise<unknown> => Promise.reject(new Error(libraryText));

  const engineFor = (): FormulaEngine => {
    switch (input.fault) {
      case 'engineLoadLibrary':
        return new FaultyEngine('load', () => new Error(libraryText));
      case 'engineLoadNetwork':
        return new FaultyEngine('load', () => networkError(libraryText));
      case 'engineRunLibrary':
        return new FaultyEngine('run', () => new Error(libraryText));
      case 'engineRunNetwork':
        return new FaultyEngine('run', () => networkError(libraryText));
      default:
        return new FormulaEngine();
    }
  };
  const engine = new EngineClient({
    createWorker: (): WorkerLike => new FakeWorker({ engine: engineFor(), onRequest: () => (input.fault === 'engineWorkerError' ? 'error' : 'host') }),
  });
  const service = new WorkbookService({
    engine,
    importer: new ImportClient({ createWorker: (): WorkerLike => new InProcessImportWorker() }),
  });

  if (isSample(input.fault) && SAMPLE !== undefined) {
    await service.open({ kind: 'sample', id: SAMPLE.id });
  } else {
    const file = { name: `${marker}.xlsx`, size: bytes.length, arrayBuffer: () => Promise.resolve(copy()) } as unknown as File;
    await service.open({ kind: 'files', files: [file] });
  }
  let ranScenario = false;
  if (service.state.phase === 'ready') {
    ranScenario = true;
    await service.runScenario(scenarioOf(input)).catch(() => undefined);
  }
  const state = service.state;
  const pageText = [
    state.engineFailure === null ? '' : describeEngineFailure(state.engineFailure),
    state.rejection === null ? '' : describeImportRejection(state.rejection),
  ].join(' ');
  service.dispose();
  return { state, phase: state.phase, ranScenario, pageText };
}

// The claims of Property 29, for one case. The expected values come from the design, not from the
// code under test.
function expectNoLeak(input: Case, observed: Observed): void {
  const marker = markerOf(input.tag);
  const libraryText = libraryTextOf(input.tag);

  // No XMLHttpRequest, WebSocket or sendBeacon call at all.
  expect(sinks.xhrCalls).toEqual([]);
  expect(sinks.webSocketCalls).toEqual([]);
  expect(sinks.beaconCalls).toEqual([]);

  // fetch: none, except the one fixed-path request of a sample, with exactly the options of
  // fetchSample and nothing else (no body, no headers).
  if (isSample(input.fault) && SAMPLE !== undefined) {
    expect(sinks.fetchCalls).toHaveLength(1);
    const [url, init] = sinks.fetchCalls[0] ?? [];
    expect(url).toBe(import.meta.env.BASE_URL + 'samples/' + SAMPLE.fileName);
    const options = init as Record<string, unknown>;
    expect(Object.keys(options).sort()).toEqual(['credentials', 'mode', 'referrerPolicy', 'signal']);
    expect(options['credentials']).toBe('omit');
    expect(options['mode']).toBe('same-origin');
    expect(options['referrerPolicy']).toBe('no-referrer');
  } else {
    expect(sinks.fetchCalls).toEqual([]);
  }
  // No call of any sink carries a marker, in its URL, headers or body.
  const everything = textOf([sinks.fetchCalls, sinks.xhrCalls, sinks.webSocketCalls, sinks.beaconCalls]);
  expect(everything).not.toContain(marker);
  expect(everything).not.toContain('LIBTEXT');

  // Console: only console.error, and only the expected records, each exactly an error category and
  // an error code.
  for (const [name, spy] of consoleSpies) {
    if (name === 'error') expect(spy.mock.calls).toEqual(expectedRecords(input.fault).map((record) => [record]));
    else expect(spy.mock.calls).toEqual([]);
  }
  for (const call of consoleSpies.get('error')?.mock.calls ?? []) {
    expect(call).toHaveLength(1);
    expect(Object.keys(call[0] as object).sort()).toEqual(['category', 'code']);
  }
  expect(textOf([...consoleSpies.values()].map((spy) => spy.mock.calls))).not.toContain(marker);

  // Error text is shown on the page only, and the page text holds no library text. (State and
  // messages may hold workbook content: that is the page, where the user's data belongs.)
  expect(textOf(observed.state)).not.toContain('LIBTEXT');
  expect(observed.pageText).not.toContain('LIBTEXT');
  expect(observed.pageText).not.toContain(marker);
  expect(libraryText).toContain('LIBTEXT');
}

const EXAMPLE_TAG = 'abc123';
const exampleOf = (fault: Fault): [Case] => [{ tag: EXAMPLE_TAG, fault, a1: 7, input: 3, formulas: [0, 1, 2, 3, 4] }];

describe('Property 29: Workbook data never reaches the network or the console', () => {
  // Feature: workbook-import-formula-runner, Property 29: Workbook data never reaches the network or the console
  it('Feature: workbook-import-formula-runner, ' + TITLE, async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async (input) => {
        const observed = await runCase(input);
        expectNoLeak(input, observed);
      }),
      { numRuns: 100, examples: FAULTS.map(exampleOf) },
    );
  });

  it('a clean run loads the marker workbook, runs a scenario and writes nothing to any sink', async () => {
    const input: Case = { tag: EXAMPLE_TAG, fault: 'none', a1: 7, input: 3, formulas: [0, 1, 2, 3, 4] };
    const observed = await runCase(input);
    expect(observed.phase).toBe('ready');
    expect(observed.ranScenario).toBe(true);
    // The marker reached the page state, so the checks above are not vacuous.
    expect(textOf(observed.state)).toContain(markerOf(EXAMPLE_TAG));
    expectNoLeak(input, observed);
  });

  it('the fixed-seed sample reaches every fault, loads, scenario runs and console records, whatever the random seed', async () => {
    const cases = fc.sample(arbCase, { seed: FLOOR_SEED, numRuns: 100 });
    const perFault = new Map<Fault, number>();
    let markerOnPage = 0;
    let scenarioRuns = 0;
    let records = 0;
    let sampleFetches = 0;
    for (const input of cases) {
      const observed = await runCase(input);
      expectNoLeak(input, observed);
      perFault.set(input.fault, (perFault.get(input.fault) ?? 0) + 1);
      if (observed.ranScenario) scenarioRuns += 1;
      if (textOf(observed.state).includes(markerOf(input.tag))) markerOnPage += 1;
      records += consoleSpies.get('error')?.mock.calls.length ?? 0;
      sampleFetches += sinks.fetchCalls.length;
    }
    for (const fault of FAULTS) expect(perFault.get(fault) ?? 0).toBeGreaterThanOrEqual(3);
    expect(scenarioRuns).toBeGreaterThanOrEqual(30);
    // Only the file cases that end ready hold the marker in the page state (faults discard it).
    expect(markerOnPage).toBeGreaterThanOrEqual(10);
    expect(records).toBeGreaterThanOrEqual(30);
    expect(sampleFetches).toBeGreaterThanOrEqual(15);
  });
});

describe('Verification of 5.3 (5.6): the automated parts and what they are', () => {
  const PARTS: readonly (readonly [string, string])[] = [
    ['Property 29 (this file)', 'src/security/dataStaysInBrowser.property.test.ts'],
    ['the source scan test', 'src/security/sourceScan.test.ts'],
    ['the import graph test', 'src/security/importGraph.test.ts'],
    ['the Engine_Worker lockdown tests', 'src/worker/lockdown.test.ts'],
    ['the Import_Worker lockdown tests', 'src/worker/lockdown.import.test.ts'],
    ['the uncaught network_disabled tests of both workers', 'src/client/networkDisabled.test.ts'],
  ];

  it.each(PARTS)('%s exists and holds tests', (_name, path) => {
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toMatch(/\bit(\.each\([^)]*\))?\(/);
  });

  it('the lockdown names exactly the five Disabled_Network_APIs, and sendBeacon is not one of them', () => {
    expect([...DISABLED_NETWORK_APIS]).toEqual(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']);
  });

  it('this file carries the Property 29 tag as a comment and in the test name', () => {
    const source = readFileSync('src/security/dataStaysInBrowser.property.test.ts', 'utf8');
    expect(source).toContain('// Feature: workbook-import-formula-runner, ' + TITLE);
  });

  it('the lockdown is a behavior of the code and not a leak check: it only throws', () => {
    // A disabled API throws a NetworkDisabledError whose message names the API and nothing else,
    // whatever it is called with. It writes nothing to the console and sends nothing.
    const scope = {};
    installLockdown(scope);
    for (const api of DISABLED_NETWORK_APIS) {
      let thrown: unknown;
      try {
        (Reflect.get(scope, api) as (...args: unknown[]) => unknown)('Mk_secret-value', { body: 'Mk_secret-value' });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(NetworkDisabledError);
      expect((thrown as Error).message).toBe(`${api} is disabled in this worker.`);
    }
    for (const spy of consoleSpies.values()) expect(spy.mock.calls).toEqual([]);
    expect(sinks.fetchCalls).toEqual([]);
  });
});
