// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { App } from '../app/App';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import type { FakeAction } from '../testing/fakeWorker';
import { FakeWorker } from '../testing/fakeWorker';

// Task 24.3, Property 31, through the production Rules_Panel (PR #66 review round 1, blocking 1).
//
// What it drives: the real App, with a real WorkbookService, the real import and engine clients,
// and fake workers (the engine host runs in process, as in `src/app/RulesPanel.test.tsx`). Each
// case loads a workbook whose sheet name and text cells hold a unique marker, types rules into the
// real RuleEditor with that marker in their sheet fields (one valid Direction rule and one rule on a
// missing marker sheet), adds them, presses Check rules and waits for the panel to show the results.
// The fault case makes the engine worker emit an error event on every run request.
//
// Oracle: spies on `fetch`, `XMLHttpRequest`, `WebSocket`, `navigator.sendBeacon`, every console
// writer, `localStorage`, `sessionStorage`, `indexedDB`, `caches` and `document.cookie` (an own
// accessor on the jsdom document, so `window.document.cookie` reaches it too), reset at the start of
// every generated case.
//
// Limits: jsdom, not a browser. The spies see calls made through the page's globals only, and no
// real Worker runs. No sample workbook is loaded (that path fetches the sample, which spec 1 allows),
// so the Bundled_Rules are covered by the reducer-level half of Property 31, not here. The
// in-browser request observation is a Browser_Rule_Test (task 28.1).

// Feature: rules-check, Property 31: No Workbook_Data leaves the page
const TITLE = 'Property 31: No Workbook_Data leaves the page, through the Rules_Panel';

const FAULTS = ['none', 'workerError'] as const;
type PanelFault = (typeof FAULTS)[number];

interface PanelCase {
  readonly tag: string;
  readonly fault: PanelFault;
  readonly a1: number;
}

const arbPanelCase: fc.Arbitrary<PanelCase> = fc.record({
  tag: fc.stringMatching(/^[a-z0-9]{6}$/),
  fault: fc.constantFrom(...FAULTS),
  a1: fc.integer({ min: -50, max: 50 }),
});

const markerOf = (tag: string): string => `Pk_${tag}`;
const sheetOf = (tag: string): string => `${markerOf(tag)}_S`;

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const text = (address: string, value: string): CellModel => ({ address, kind: 'constant', value: { type: 'text', value } });

function modelOf(input: PanelCase): WorkbookModel {
  return {
    fileName: `${markerOf(input.tag)}_F.xlsx`,
    date1904: false,
    sheets: [
      {
        name: sheetOf(input.tag),
        visibility: 'visible',
        cells: [
          num('A1', input.a1),
          text('A2', `${markerOf(input.tag)}_T`),
          { address: 'B1', kind: 'formula', formula: 'A1*2' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
}

// ---- The sinks ----

interface Sinks {
  fetchCalls: unknown[][];
  xhrCalls: unknown[][];
  webSocketCalls: unknown[][];
  beaconCalls: unknown[][];
  storageTouches: string[];
}

const sinks: Sinks = { fetchCalls: [], xhrCalls: [], webSocketCalls: [], beaconCalls: [], storageTouches: [] };
let consoleSpies: Map<string, MockInstance>;

function resetSinks(): void {
  sinks.fetchCalls.length = 0;
  sinks.xhrCalls.length = 0;
  sinks.webSocketCalls.length = 0;
  sinks.beaconCalls.length = 0;
  sinks.storageTouches.length = 0;
  for (const spy of consoleSpies.values()) spy.mockClear();
}

// Records every property read or write and every call, as a storage API would be used.
function storageStub(name: string): unknown {
  const target = function stub(): void {};
  return new Proxy(target, {
    get: (_t, key) => {
      sinks.storageTouches.push(`${name}.${String(key)}`);
      return storageStub(`${name}.${String(key)}`);
    },
    set: (_t, key) => {
      sinks.storageTouches.push(`${name}.${String(key)}=`);
      return true;
    },
    apply: () => {
      sinks.storageTouches.push(`${name}()`);
      return undefined;
    },
  });
}

beforeEach(() => {
  consoleSpies = new Map(CONSOLE_WRITERS.map((name) => [name, vi.spyOn(console, name).mockImplementation(() => undefined)]));
  vi.stubGlobal('fetch', (...args: unknown[]): Promise<unknown> => {
    sinks.fetchCalls.push(args);
    return Promise.reject(new Error('no fetch expected'));
  });
  vi.stubGlobal('XMLHttpRequest', function recorder(...args: unknown[]): void {
    sinks.xhrCalls.push(args);
  });
  vi.stubGlobal('WebSocket', function recorder(...args: unknown[]): void {
    sinks.webSocketCalls.push(args);
  });
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (...args: unknown[]): boolean => {
      sinks.beaconCalls.push(args);
      return true;
    },
  });
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB', 'caches']) vi.stubGlobal(name, storageStub(name));
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: (): string => {
      sinks.storageTouches.push('document.cookie');
      return '';
    },
    set: (value: string) => {
      sinks.storageTouches.push(`document.cookie=${value}`);
    },
  });
  resetSinks();
});
afterEach(() => {
  cleanup();
  for (const spy of consoleSpies.values()) spy.mockRestore();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'sendBeacon');
  Reflect.deleteProperty(document, 'cookie');
});

// ---- One case through the App ----

class ImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  constructor(private readonly model: WorkbookModel) {}
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: this.model, notices: [] }));
  }
  terminate(): void {}
}

function serviceFor(input: PanelCase, counter: { runs: number }): () => WorkbookService {
  const model = modelOf(input);
  const onRequest = (message: unknown): FakeAction => {
    if ((message as { type?: string }).type !== 'run') return 'host';
    counter.runs += 1;
    return input.fault === 'workerError' ? 'error' : 'host';
  };
  return () =>
    new WorkbookService({
      engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker({ onRequest }) }),
      importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker(model) }),
      ownsEngine: true,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
}

// The New rule form: each added rule shows its own editor with the same field labels.
function type(label: string, value: string): void {
  fireEvent.change(within(screen.getByRole('form', { name: 'New rule' })).getByLabelText(label), { target: { value } });
}

function addDirectionRule(inputSheet: string, watchedSheet: string): void {
  type('Input cell sheet', inputSheet);
  type('Input cell cell', 'A1');
  type('Input cell probe min', '0');
  type('Input cell probe max', '3');
  type('Input cell probe resolution', '1');
  type('Watched cell sheet', watchedSheet);
  type('Watched cell cell', 'B1');
  fireEvent.click(within(screen.getByRole('form', { name: 'New rule' })).getByRole('button', { name: 'Add rule' }));
}

interface PanelObserved {
  readonly panelText: string;
  readonly runs: number;
}

async function runPanelCase(input: PanelCase): Promise<PanelObserved> {
  resetSinks();
  const counter = { runs: 0 };
  const sheet = sheetOf(input.tag);
  try {
    render(<App createService={serviceFor(input, counter)} />);
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [new File(['x'], `${markerOf(input.tag)}.xlsx`)] } });
    await screen.findByRole('region', { name: 'Workbook summary' });
    addDirectionRule(sheet, sheet);
    addDirectionRule(`${sheet}_missing`, sheet);
    fireEvent.click(screen.getByRole('button', { name: 'Check rules' }));
    if (input.fault === 'none') {
      // The Check has ended when the button is back and no rule shows as not checked yet.
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Check rules' })).toBeTruthy();
        expect(screen.queryByText('Not checked yet')).toBeNull();
      });
    } else {
      // A worker error stops the engine: the App drops the workbook and its rules.
      await screen.findByText('The engine stopped because of an internal fault. Open the file again.');
    }
    return { panelText: screen.getByRole('region', { name: 'Rules' }).textContent ?? '', runs: counter.runs };
  } finally {
    cleanup();
  }
}

function expectNoLeak(input: PanelCase, observed: PanelObserved): void {
  // No request and no storage touch of any kind.
  expect(sinks.fetchCalls).toEqual([]);
  expect(sinks.xhrCalls).toEqual([]);
  expect(sinks.webSocketCalls).toEqual([]);
  expect(sinks.beaconCalls).toEqual([]);
  expect(sinks.storageTouches).toEqual([]);
  // Nothing reaches the console on the clean path. On a worker error, only records of an error
  // category and code, with no marker.
  for (const [name, spy] of consoleSpies) {
    if (name !== 'error' || input.fault === 'none') expect(spy.mock.calls, name).toEqual([]);
  }
  const written = JSON.stringify([...consoleSpies.values()].map((spy) => spy.mock.calls));
  expect(written).not.toContain(markerOf(input.tag));
  for (const call of consoleSpies.get('error')?.mock.calls ?? []) {
    expect(call).toHaveLength(1);
    expect(Object.keys(call[0] as object).sort()).toEqual(['category', 'code']);
  }
  // The Check reached the engine.
  expect(observed.runs).toBeGreaterThan(0);
}

describe(TITLE, () => {
  it('Feature: rules-check, ' + TITLE, async () => {
    await fc.assert(
      fc.asyncProperty(arbPanelCase, async (input) => {
        const observed = await runPanelCase(input);
        expectNoLeak(input, observed);
      }),
      {
        numRuns: 6,
        examples: FAULTS.map((fault): [PanelCase] => [{ tag: 'abc123', fault, a1: 3 }]),
      },
    );
  });

  it('a clean case shows the marker and a Holds result on the page and still writes to no sink', async () => {
    const input: PanelCase = { tag: 'abc123', fault: 'none', a1: 3 };
    const observed = await runPanelCase(input);
    // Not vacuous: the marker sheet reaches the page through both rules, and the valid rule ran.
    expect(observed.panelText).toContain(sheetOf(input.tag));
    expect(observed.panelText).toContain(`${sheetOf(input.tag)}_missing`);
    expect(observed.panelText).toContain('Holds');
    expectNoLeak(input, observed);
  });

  it('the cookie and storage spies are the ones the page reaches, through window too', () => {
    resetSinks();
    window.document.cookie = 'x=1';
    window.localStorage.getItem('x');
    expect(sinks.storageTouches).toEqual(['document.cookie=x=1', 'localStorage.getItem', 'localStorage.getItem()']);
  });
});
