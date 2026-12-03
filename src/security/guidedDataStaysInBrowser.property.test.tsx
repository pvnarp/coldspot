// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { App } from '../app/App';
import { CheckingScreen } from '../app/screens/CheckingScreen';
import { FindingDetail } from '../app/screens/FindingDetail';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { validateBinding } from '../rules/binding/validate';
import { buildCellIndex } from '../rules/cellIndex';
import type { NumberFormatSource } from '../rules/number/source';
import type { BrokenDetail, Rule, RuleResult, RuleSpec } from '../rules/types';
import { detailView } from '../rules/view/detailView';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';

// Task 22.3 (spec 3, Requirements 17.6 and 17.9; design, Property 24). Extends spec 2 Property 31
// (`rulesDataStaysInBrowser.panel.property.test.tsx`). It runs in the container suite with the other
// property tests (`npm test`, so the Gate runs it). Kiro runs property-based tests in the IDE; that run
// is the owner's and has not happened here.
//
// What it drives. Each generated case loads a workbook whose file name, sheet name and a text cell hold
// a unique marker, through the real App with fake workers (the engine host runs in process). It then:
// 1. shows the Landing and the Say_Screen, types a rule whose Watched_Cell text holds a marker (a rule
//    parameter that is no address), which opens the Fix_Screen, and goes back;
// 2. adds a valid rule, presses Check rules, and reaches the Overview (the All_Clear_State when the rule
//    holds, the Overview with a Ghost_Marker when it breaks);
// 3. opens the Results_View (Step 3, "Findings");
// 4. for a broken rule, opens the Finding_Detail and presses "Copy the breaking input" with a fake
//    clipboard;
// 5. drops a second file, whose name holds a marker, on the Recheck_Row, and waits for the new Check.
// Two Screens that a run cannot be made to show are rendered from literal props with markers: the
// Checking_Screen (a marker in the running Rule_Sentence) and the Finding_Detail built with a
// Cell_Number_Format source whose code holds a marker.
//
// Oracle. Fakes for fetch, XMLHttpRequest, WebSocket, sendBeacon, every console writer, safeLog's two
// writers, localStorage, sessionStorage, indexedDB, caches, document.cookie, history.pushState and
// history.replaceState each record their arguments. The recorded text is searched for the marker
// prefix. Only the fake clipboard and the DOM may hold one. The location hash must stay empty.
//
// Limits: jsdom, not a browser, and no real Worker. The fakes see calls made through the page's globals
// only. The importer keeps no Cell_Number_Formats today, so the App cannot carry one; the marker format
// code reaches the code only through the literal-props Finding_Detail. Sample workbooks are not loaded
// (that path fetches the sample, which spec 1 allows and the browser tests observe). The in-browser
// request observation is a Browser_Guided_Test.

const recorded = vi.hoisted(() => ({ safeLog: [] as unknown[][] }));
vi.mock('../log/safeLog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../log/safeLog')>();
  return {
    ...actual,
    logFault: (...args: Parameters<typeof actual.logFault>): void => {
      recorded.safeLog.push(args);
      actual.logFault(...args);
    },
    logFixHintMissing: (...args: Parameters<typeof actual.logFixHintMissing>): void => {
      recorded.safeLog.push(['logFixHintMissing', ...args]);
      actual.logFixHintMissing(...args);
    },
  };
});

// Feature: guided-check-ui, Property 24: Workbook_Data stays on the page
const TITLE = 'Property 24: Workbook_Data stays on the page';
const SLOW = { timeout: 8000 };

interface GuidedCase {
  readonly tag: string;
  readonly broken: boolean;
  readonly a1: number;
}

const arbCase: fc.Arbitrary<GuidedCase> = fc.record({
  tag: fc.stringMatching(/^[a-z0-9]{6}$/),
  broken: fc.boolean(),
  a1: fc.integer({ min: -50, max: 50 }),
});

const marker = (tag: string): string => `Zq_${tag}`;
const sheetOf = (tag: string): string => `${marker(tag)}_S`;

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const text = (address: string, value: string): CellModel => ({ address, kind: 'constant', value: { type: 'text', value } });
const fx = (address: string, formula: string): CellModel => ({ address, kind: 'formula', formula });

function modelOf(input: GuidedCase): WorkbookModel {
  return {
    fileName: `${marker(input.tag)}_F.xlsx`,
    date1904: false,
    sheets: [
      {
        name: sheetOf(input.tag),
        visibility: 'visible',
        // B1 falls as A1 rises (a Direction rule on B1 breaks); B2 rises with A1 (a rule on B2 holds).
        cells: [num('A1', input.a1), text('A2', `${marker(input.tag)}_T`), fx('B1', '10-A1'), fx('B2', 'A1*2')],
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
  historyCalls: unknown[][];
  clipboardWrites: string[];
}

const sinks: Sinks = { fetchCalls: [], xhrCalls: [], webSocketCalls: [], beaconCalls: [], storageTouches: [], historyCalls: [], clipboardWrites: [] };
let consoleSpies: Map<string, MockInstance>;
let historySpies: MockInstance[] = [];

function resetSinks(): void {
  sinks.fetchCalls.length = 0;
  sinks.xhrCalls.length = 0;
  sinks.webSocketCalls.length = 0;
  sinks.beaconCalls.length = 0;
  sinks.storageTouches.length = 0;
  sinks.historyCalls.length = 0;
  sinks.clipboardWrites.length = 0;
  recorded.safeLog.length = 0;
  for (const spy of consoleSpies.values()) spy.mockClear();
}

function storageStub(name: string): unknown {
  const target = function stub(): void {};
  return new Proxy(target, {
    get: (_t, key) => {
      sinks.storageTouches.push(`${name}.${String(key)}`);
      return storageStub(`${name}.${String(key)}`);
    },
    set: (_t, key, value) => {
      sinks.storageTouches.push(`${name}.${String(key)}=${String(value)}`);
      return true;
    },
    apply: (_t, _this, args) => {
      sinks.storageTouches.push(`${name}(${args.map(String).join(',')})`);
      return undefined;
    },
  });
}

beforeEach(() => {
  consoleSpies = new Map(CONSOLE_WRITERS.map((name) => [name, vi.spyOn(console, name).mockImplementation(() => undefined)]));
  historySpies = (['pushState', 'replaceState'] as const).map((name) =>
    vi.spyOn(window.history, name).mockImplementation((...args: unknown[]) => {
      sinks.historyCalls.push([name, ...args]);
    }),
  );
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
  // The one place Workbook_Data may go: the fake clipboard (Requirement 17, criterion 7).
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (value: string): Promise<void> => {
        sinks.clipboardWrites.push(value);
        return Promise.resolve();
      },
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
  for (const spy of historySpies) spy.mockRestore();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'sendBeacon');
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(document, 'cookie');
});

// ---- The App with fake workers ----

class ImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  constructor(private readonly model: WorkbookModel) {}
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: structuredClone(this.model), notices: [] }));
  }
  terminate(): void {}
}

function serviceFor(input: GuidedCase): () => WorkbookService {
  const model = modelOf(input);
  return () =>
    new WorkbookService({
      engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker({ onRequest: () => 'host' }) }),
      importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker(model) }),
      ownsEngine: true,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
}

function dropFile(name: string): void {
  const file = { name, size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [file] } });
}

function fillCard(watched: string): void {
  const card = within(screen.getByRole('group', { name: 'Never goes down' }));
  fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: watched } });
  fireEvent.change(card.getByRole('textbox', { name: 'Input cell' }), { target: { value: 'A1' } });
  const spins = card.getAllByRole('spinbutton').slice(-3);
  ['0', '3', '1'].forEach((value, i) => fireEvent.change(spins[i] as HTMLElement, { target: { value } }));
  fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
}

const overviewOrClear = /^Coldspot: (Overview|All clear)$/;

interface Observed {
  /** The Screens the run reached, by document title. */
  readonly titles: string[];
  /** True when the page text held the sheet marker at the end of some step. */
  readonly pageHeldMarker: boolean;
}

async function runCase(input: GuidedCase): Promise<Observed> {
  resetSinks();
  const m = marker(input.tag);
  const titles: string[] = [];
  let pageHeldMarker = false;
  const note = (): void => {
    titles.push(document.title);
    if (document.body.textContent?.includes(m) === true) pageHeldMarker = true;
  };
  try {
    render(<App createService={serviceFor(input)} />);
    note();
    dropFile(`${m}_F.xlsx`);
    await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
    note();
    // A rule parameter that is marker text and no address: the Fix_Screen shows it and adds no rule.
    fillCard(`${m}_P`);
    await screen.findByRole('heading', { name: 'This rule needs a fix' }, SLOW);
    note();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the rules' }));
    await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
    fillCard(input.broken ? 'B1' : 'B2');
    fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    note();
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    await waitFor(() => expect(document.title).toBe('Coldspot: Findings'), SLOW);
    note();
    if (input.broken) {
      fireEvent.click(await screen.findByRole('button', { name: 'See the details' }, SLOW));
      await waitFor(() => expect(document.title).toBe('Coldspot: Finding detail'), SLOW);
      note();
      fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
      await waitFor(() => expect(sinks.clipboardWrites).toHaveLength(1), SLOW);
      fireEvent.click(screen.getByRole('button', { name: 'Back to findings' }));
      await waitFor(() => expect(document.title).toBe('Coldspot: Findings'), SLOW);
    }
    // The Recheck_Row: a second file whose name holds a marker.
    dropFile(`${m}_G.xlsx`);
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    note();
    await waitFor(() => expect(screen.queryByText('Not checked yet')).toBeNull(), SLOW);
  } finally {
    cleanup();
  }
  renderLiteralScreens(input);
  return { titles, pageHeldMarker };
}

// The Checking_Screen and a Finding_Detail with a Cell_Number_Format whose code holds a marker.
function renderLiteralScreens(input: GuidedCase): void {
  const m = marker(input.tag);
  const sheet = sheetOf(input.tag);
  const spec: RuleSpec = {
    kind: 'direction',
    input: { cell: { sheet, address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } },
    watched: { sheet, address: 'B1' },
  };
  const rule: Rule = { id: 1, revision: 0, spec };
  const broken: BrokenDetail = {
    cell: { sheet, address: 'B1' },
    inputs: [{ cell: { sheet, address: 'A1' }, value: 3 }],
    pair: { from: 2, raised: 3 },
    expected: { kind: 'notBelow', value: 8 },
    actual: { kind: 'number', value: 7 },
  };
  const result: RuleResult = { ruleId: 1, revision: 0, scenariosTried: 40, status: 'broken', broken };
  const model = modelOf(input);
  const checked = validateBinding(spec, buildCellIndex(model));
  const formats: NumberFormatSource = { formatOf: () => `${m}_N`, };
  const view = detailView(rule, result, checked.ok ? checked.binding : undefined, formats);
  if (view === null) throw new Error('the Broken result has no detail');
  render(createElement(CheckingScreen, { finished: 1, total: 3, runningSentence: `${m}_R should never go down`, budget: 2000, reduced: false }));
  cleanup();
  const clipboardBefore = sinks.clipboardWrites.length;
  render(createElement(FindingDetail, { detail: view, onBack: () => undefined }));
  fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
  cleanup();
  void clipboardBefore;
}

// What the sinks hold, as text, for the marker search. The clipboard writes are left out on purpose.
function leaked(): string {
  return JSON.stringify({
    fetch: sinks.fetchCalls,
    xhr: sinks.xhrCalls,
    webSocket: sinks.webSocketCalls,
    beacon: sinks.beaconCalls,
    storage: sinks.storageTouches,
    history: sinks.historyCalls,
    safeLog: recorded.safeLog,
    console: [...consoleSpies.values()].map((spy) => spy.mock.calls),
  });
}

function expectNoLeak(input: GuidedCase): void {
  expect(sinks.fetchCalls).toEqual([]);
  expect(sinks.xhrCalls).toEqual([]);
  expect(sinks.webSocketCalls).toEqual([]);
  expect(sinks.beaconCalls).toEqual([]);
  expect(sinks.storageTouches).toEqual([]);
  expect(sinks.historyCalls).toEqual([]);
  expect(window.location.hash).toBe('');
  // A clean run writes nothing to the console: only an error category and code may ever reach it, and
  // nothing fails here.
  for (const [name, spy] of consoleSpies) expect(spy.mock.calls, `console.${name}`).toEqual([]);
  expect(leaked()).not.toContain(marker(input.tag));
  // The Zq_ prefix is shared by every marker, so no marker of another kind slipped through either.
  expect(leaked()).not.toContain('Zq_');
}

describe(TITLE, () => {
  it('Feature: guided-check-ui, ' + TITLE + ' (Requirements 17.6, 17.9)', async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async (input) => {
        const observed = await runCase(input);
        expectNoLeak(input);
        // Not vacuous: the markers did reach the page, the run reached the Results_View, and for a broken
        // rule the fake clipboard (the one allowed place) took the copy, the sheet marker among it.
        expect(observed.pageHeldMarker).toBe(true);
        expect(observed.titles).toContain('Coldspot: Findings');
        if (input.broken) {
          expect(observed.titles).toContain('Coldspot: Finding detail');
          expect(sinks.clipboardWrites.length).toBeGreaterThanOrEqual(1);
          expect(sinks.clipboardWrites.join('\n')).toContain(sheetOf(input.tag));
        } else {
          expect(observed.titles).toContain('Coldspot: All clear');
        }
      }),
      {
        numRuns: 100,
        examples: [
          [{ tag: 'abc123', broken: true, a1: 3 }],
          [{ tag: 'abc123', broken: false, a1: 3 }],
        ],
      },
    );
  }, 300_000);

  it('the sinks are the ones the page reaches, through window too, and a marker in a sink is found', () => {
    resetSinks();
    window.document.cookie = 'x=1';
    window.localStorage.getItem('x');
    window.history.pushState({ a: 'Zq_planted' }, '', '/x');
    expect(sinks.storageTouches).toEqual(['document.cookie=x=1', 'localStorage.getItem', 'localStorage.getItem(x)']);
    expect(leaked()).toContain('Zq_planted');
  });
});
