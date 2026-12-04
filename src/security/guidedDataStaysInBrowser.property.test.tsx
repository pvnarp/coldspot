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
import type { BrokenDetail, Observed, Rule, RuleResult, RuleSpec } from '../rules/types';
import { detailView } from '../rules/view/detailView';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { FakeWorker } from '../testing/fakeWorker';

// Task 22.3 (spec 3, Requirements 17.6 and 17.9; design, Property 24). Extends spec 2 Property 31
// (`rulesDataStaysInBrowser.panel.property.test.tsx`). It runs in the container suite with the other
// property tests (`npm test`, so the Gate runs it). Kiro runs property-based tests in the IDE; that run
// is the owner's and has not happened here.
//
// Generator. `arbWorkbookModel` gives the workbook (sheets, cells, defined names, external links). Per
// case the test adds a unique marker `Zq_<tag>_<category>` to: the file name (F), a first sheet that
// holds the rule cells (S), every text constant of the generated sheets and a text cell of the rule
// sheet (V), a rule parameter that is no address (P), the second file of the Recheck_Row (G), a file
// of the wrong type (X), the running Rule_Sentence (R), a Cell_Number_Format code (N) and a text-valued
// result (T). `broken` picks a rule that breaks or one that holds. `textRule` adds a rule on a cell
// whose value is text (a text-valued result of the real engine).
//
// What it drives. Through the real App with fake workers (the engine host runs in process): the
// Landing, a file of the wrong type (a File_Problem), the real file, the Say_Screen, a rule parameter
// that is marker text (the Fix_Screen), a valid rule, Check rules, the Overview or All_Clear_State, the
// Results_View, for a broken rule the Finding_Detail and "Copy the breaking input" with a fake
// clipboard, and a second file dropped on the Recheck_Row. Three Screens a run cannot be made to show
// are rendered from literal props: the Checking_Screen, a Finding_Detail whose number format source
// returns a supported code with a quoted marker (so the marker reaches the displayed figures), and a
// Finding_Detail whose actual result is text.
//
// Oracle. Fakes for fetch, XMLHttpRequest, WebSocket, sendBeacon, every console writer, safeLog's two
// writers, localStorage, sessionStorage, indexedDB, caches, document.cookie, history.pushState and
// history.replaceState each record their arguments. The recorded text is searched for the marker
// prefix. Only the fake clipboard and the DOM may hold one. The location hash must stay empty.
// Positive checks (so a missing path fails): each category that has an intended consumer is asserted
// to have reached it. F, G, S and P must have been in the DOM at some step, X must have raised the
// File_Problem alert, R, N and T must be in the DOM of their literal screen, and for a broken rule the
// fake clipboard must hold S. V reaches the engine only: no Screen of the guided page prints a text
// constant of a sheet, so V has no consumer to assert, and the leak search covers it.
//
// Limits: jsdom, not a browser, and no real Worker. The fakes see calls made through the page's globals
// only. The importer keeps no Cell_Number_Formats today, so the App cannot carry one; the format code
// reaches the figures only through the literal-props Finding_Detail. Sample workbooks are not loaded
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
  readonly textRule: boolean;
  readonly a1: number;
  readonly base: WorkbookModel;
}

const arbCase: fc.Arbitrary<GuidedCase> = fc.record({
  tag: fc.stringMatching(/^[a-z0-9]{6}$/),
  broken: fc.boolean(),
  textRule: fc.boolean(),
  a1: fc.integer({ min: -50, max: 50 }),
  base: arbWorkbookModel,
});

const marker = (tag: string): string => `Zq_${tag}`;
const sheetOf = (tag: string): string => `${marker(tag)}_S`;
const fileOf = (tag: string): string => `${marker(tag)}_F.xlsx`;
const secondFileOf = (tag: string): string => `${marker(tag)}_G.xlsx`;
const wrongFileOf = (tag: string): string => `${marker(tag)}_X.txt`;

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const text = (address: string, value: string): CellModel => ({ address, kind: 'constant', value: { type: 'text', value } });
const fx = (address: string, formula: string): CellModel => ({ address, kind: 'formula', formula });

// A small base workbook for the two fixed examples, with one text constant to carry a V marker.
const PLAIN_BASE: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  sheets: [{ name: 'Data', visibility: 'visible', cells: [text('A1', 'hello'), num('B1', 2)] }],
  names: [],
  externalLinks: [],
};

// The generated workbook with every text constant replaced by a unique V marker, behind a first sheet
// that holds the rule cells: B1 falls as A1 rises (a Direction rule on B1 breaks), B2 rises with A1 (a
// rule on B2 holds), B3 is the text of A2 (a text-valued result).
function modelOf(input: GuidedCase): WorkbookModel {
  let count = 0;
  const generated = input.base.sheets.map((sheet) => ({
    ...sheet,
    cells: sheet.cells.map((cell): CellModel => {
      if (cell.kind === 'constant' && cell.value.type === 'text') {
        count += 1;
        return text(cell.address, `${marker(input.tag)}_V${count}`);
      }
      return cell;
    }),
  }));
  return {
    ...input.base,
    fileName: fileOf(input.tag),
    sheets: [
      {
        name: sheetOf(input.tag),
        visibility: 'visible',
        cells: [num('A1', input.a1), text('A2', `${marker(input.tag)}_V0`), fx('B1', '10-A1'), fx('B2', 'A1*2'), fx('B3', 'A2')],
      },
      ...generated,
    ],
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
    const { id, fileName } = message as { id: number; fileName: string };
    const model = { ...structuredClone(this.model), fileName };
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model, notices: [] }));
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
  fireEvent.click(card.getByRole('button', { name: /^Add (another )?rule$/ }));
}

const overviewOrClear = /^Coldspot: (Overview|All clear)$/;

/** The marker categories that reach the page (the DOM) through the real App. */
type PageCategory = 'F' | 'G' | 'S' | 'P';

interface Observed24 {
  /** The Screens the run reached, by document title. */
  readonly titles: string[];
  /** The categories whose marker was in the page text at some step. */
  readonly inDom: Set<PageCategory>;
  /** True when the File_Problem alert of the wrong-type file showed. */
  readonly problemShown: boolean;
  /** The text of that alert. It must hold no file name (spec 3, Requirement 4, criterion 9). */
  readonly problemText: string;
}

async function runCase(input: GuidedCase): Promise<Observed24> {
  resetSinks();
  const m = marker(input.tag);
  const titles: string[] = [];
  const inDom = new Set<PageCategory>();
  const wanted: readonly [PageCategory, string][] = [
    ['F', fileOf(input.tag)],
    ['G', secondFileOf(input.tag)],
    ['S', sheetOf(input.tag)],
    ['P', `${m}_P`],
  ];
  const note = (): void => {
    titles.push(document.title);
    const page = document.body.textContent ?? '';
    for (const [category, value] of wanted) if (page.includes(value)) inDom.add(category);
  };
  const problem = { shown: false, text: '' };
  try {
    render(<App createService={serviceFor(input)} />);
    note();
    // A file of the wrong type: a File_Problem, whose text holds no file name.
    dropFile(wrongFileOf(input.tag));
    const alert = await screen.findByRole('alert', {}, SLOW);
    problem.shown = true;
    problem.text = alert.textContent ?? '';
    note();
    dropFile(fileOf(input.tag));
    await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
    note();
    // A rule parameter that is marker text and no address: the Fix_Screen shows it and adds no rule.
    fillCard(`${m}_P`);
    await screen.findByRole('heading', { name: 'This rule needs a fix' }, SLOW);
    note();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the rules' }));
    await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
    fillCard(input.broken ? 'B1' : 'B2');
    if (input.textRule) {
      await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
      fillCard('B3');
    }
    fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    note();
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    await waitFor(() => expect(document.title).toBe('Coldspot: Findings'), SLOW);
    note();
    if (input.broken) {
      fireEvent.click((await screen.findAllByRole('button', { name: 'See why' }, SLOW))[0] as HTMLElement);
      await waitFor(() => expect(document.title).toBe('Coldspot: Finding detail'), SLOW);
      note();
      fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
      await waitFor(() => expect(sinks.clipboardWrites).toHaveLength(1), SLOW);
      fireEvent.click(screen.getByRole('button', { name: 'Back to findings' }));
      await waitFor(() => expect(document.title).toBe('Coldspot: Findings'), SLOW);
    }
    // The Recheck_Row: a second file whose name holds a marker.
    dropFile(secondFileOf(input.tag));
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    await waitFor(() => expect(document.body.textContent ?? '').toContain(secondFileOf(input.tag)), SLOW);
    note();
    await waitFor(() => expect(screen.queryByText('Not checked yet')).toBeNull(), SLOW);
  } finally {
    cleanup();
  }
  return { titles, inDom, problemShown: problem.shown, problemText: problem.text };
}

interface LiteralScreens {
  readonly checkingDom: string;
  readonly formatDom: string;
  readonly formatCopied: string;
  readonly textDom: string;
  readonly textCopied: string;
}

function detailFor(input: GuidedCase, actual: Observed, formats: NumberFormatSource): ReturnType<typeof detailView> {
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
    actual,
  };
  const result: RuleResult = { ruleId: 1, revision: 0, scenariosTried: 40, status: 'broken', broken };
  const checked = validateBinding(spec, buildCellIndex(modelOf(input)));
  return detailView(rule, result, checked.ok ? checked.binding : undefined, formats);
}

// Renders a Finding_Detail, presses "Copy the breaking input", and returns what the DOM and the fake
// clipboard hold.
function renderDetail(input: GuidedCase, actual: Observed, formats: NumberFormatSource): { dom: string; copied: string } {
  const view = detailFor(input, actual, formats);
  if (view === null) throw new Error('the Broken result has no detail');
  const before = sinks.clipboardWrites.length;
  render(createElement(FindingDetail, { detail: view, onBack: () => undefined }));
  const dom = document.body.textContent ?? '';
  fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
  const copied = sinks.clipboardWrites.slice(before).join('\n');
  cleanup();
  return { dom, copied };
}

// The Checking_Screen, a Finding_Detail whose Cell_Number_Format source gives a supported code with a
// quoted marker (the code `"<marker>_N"#,##0.00` is read by `parseNumberFormat`, so the marker is a
// prefix of every figure), and a Finding_Detail whose actual result is text holding a marker.
function renderLiteralScreens(input: GuidedCase): LiteralScreens {
  const m = marker(input.tag);
  render(createElement(CheckingScreen, { finished: 1, total: 3, runningSentence: `${m}_R should never go down`, budget: 2000, planned: 78, reduced: false }));
  const checkingDom = document.body.textContent ?? '';
  cleanup();
  const formats: NumberFormatSource = { formatOf: () => `"${m}_N"#,##0.00` };
  const format = renderDetail(input, { kind: 'number', value: 7 }, formats);
  const textResult = renderDetail(input, { kind: 'text', value: `${m}_T` }, { formatOf: () => undefined });
  return { checkingDom, formatDom: format.dom, formatCopied: format.copied, textDom: textResult.dom, textCopied: textResult.copied };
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

// Every marker category reached its intended consumer, so a path that went missing fails the property
// instead of leaving the leak search with nothing to find.
function expectPathsReached(input: GuidedCase, observed: Observed24, literal: LiteralScreens): void {
  const m = marker(input.tag);
  expect(observed.problemShown, 'X: the wrong-type file raised a File_Problem').toBe(true);
  expect(observed.problemText, 'X: the File_Problem text holds no file name').not.toContain(m);
  for (const category of ['F', 'G', 'S', 'P'] as const) {
    expect(observed.inDom.has(category), `${category}: the marker was in the DOM`).toBe(true);
  }
  expect(literal.checkingDom, 'R: the running sentence is in the Checking_Screen').toContain(`${m}_R should never go down`);
  expect(literal.formatDom, 'N: the format marker reached the displayed figures').toContain(`${m}_N`);
  expect(literal.textDom, 'T: the text-valued result is in the DOM').toContain(`${m}_T`);
  // The copy of the literal details goes to the fake clipboard only (it may hold markers there).
  expect(literal.formatCopied, 'the literal detail was copied').not.toBe('');
  expect(literal.textCopied, 'the text-valued detail was copied').not.toBe('');
  expect(observed.titles).toContain('Coldspot: Findings');
  if (input.broken) {
    expect(observed.titles).toContain('Coldspot: Finding detail');
    expect(sinks.clipboardWrites.length).toBeGreaterThanOrEqual(1);
    expect(sinks.clipboardWrites.join('\n'), 'S: the sheet marker reached the fake clipboard').toContain(sheetOf(input.tag));
  } else if (!input.textRule) {
    expect(observed.titles).toContain('Coldspot: All clear');
  }
}

describe(TITLE, () => {
  it('Feature: guided-check-ui, ' + TITLE + ' (Requirements 17.6, 17.9)', async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async (input) => {
        const observed = await runCase(input);
        const literal = renderLiteralScreens(input);
        expectNoLeak(input);
        expectPathsReached(input, observed, literal);
      }),
      {
        numRuns: 100,
        examples: [
          [{ tag: 'abc123', broken: true, textRule: false, a1: 3, base: PLAIN_BASE }],
          [{ tag: 'abc123', broken: false, textRule: true, a1: 3, base: PLAIN_BASE }],
        ],
      },
    );
  }, 600_000);

  it('the sinks are the ones the page reaches, through window too, and a marker in a sink is found', () => {
    resetSinks();
    window.document.cookie = 'x=1';
    window.localStorage.getItem('x');
    window.history.pushState({ a: 'Zq_planted' }, '', '/x');
    expect(sinks.storageTouches).toEqual(['document.cookie=x=1', 'localStorage.getItem', 'localStorage.getItem(x)']);
    expect(leaked()).toContain('Zq_planted');
  });

  it('a path that goes missing fails the check: no marker in the DOM, no File_Problem', () => {
    const input: GuidedCase = { tag: 'abc123', broken: true, textRule: false, a1: 3, base: PLAIN_BASE };
    const none: Observed24 = { titles: [], inDom: new Set(), problemShown: false, problemText: '' };
    const literal: LiteralScreens = { checkingDom: '', formatDom: '', formatCopied: '', textDom: '', textCopied: '' };
    expect(() => expectPathsReached(input, none, literal)).toThrow();
  });
});
