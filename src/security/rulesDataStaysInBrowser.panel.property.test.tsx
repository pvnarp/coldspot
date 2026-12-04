// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { MockInstance } from 'vitest';
import { App } from '../app/App';
import { RulesPanel } from '../app/RulesPanel';
import { useRules } from '../app/useRules';
import { useWorkbookService } from '../app/useWorkbookService';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { CellModel, WorkbookModel } from '../model/workbook';
import type { RuleSpec } from '../rules/types';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import type { FakeAction } from '../testing/fakeWorker';
import { FakeWorker } from '../testing/fakeWorker';

// Task 24.3, Property 31, through the production Rules_Panel (PR #66 review round 1, blocking 1).
//
// What it drives: the real App, with a real WorkbookService, the real import and engine clients,
// and fake workers (the engine host runs in process, as in `src/app/RulesPanel.test.tsx`). Each
// case loads a workbook whose sheet name and text cells hold a unique marker, types rules into the
// real Say_Screen "Never goes down" card with marker text in their cell fields (one valid Direction
// rule and one rule whose Input cell is marker text that is no address), adds them, presses Check
// rules and waits for the panel to show the results. A second case (see "unknown sheet" below)
// puts a rule on a sheet the workbook does not have through the rules store and the Step 3 bridge.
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

// What the console holds after an engine worker error event: the one record that
// src/client/WorkbookService.ts writes for an engine failure, observed in this test.
const WORKER_ERROR_RECORDS: readonly unknown[][] = [[{ category: 'engine', code: 'worker_error' }]];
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

// Task 9.4 (Requirements 6.2, 6.9, 6.10): rules are typed into the Say_Screen card "Never goes down"
// instead of the retired New rule form. The workbook has one sheet, so there is no sheet choice and the
// marker-bearing "missing" rule is made by typing a marker-bearing text that is no cell address into
// the Input cell. Task 10.3 (Requirements 6.10, 7.1): spec 2 reads that text as an invalid address, so
// the page now shows the Fix_Screen with the typed text and adds no rule, where it used to keep the
// rule and show Not run after the Check. The case goes Back to the rules and checks the one rule that
// binds. The marker still goes into typed rule text and onto the page, and every no-leak check on the
// sinks and the console is unchanged. The Not run result with a missing sheet named stays covered by
// the bridge case below.
function addDirectionRule(inputCell: string): void {
  const card = within(screen.getByRole('group', { name: 'Never goes down' }));
  const typeIn = (label: string, value: string): void => {
    fireEvent.change(card.getByLabelText(label), { target: { value } });
  };
  typeIn('Input cell', inputCell);
  typeIn(`Try values for ${inputCell} smallest`, '0');
  typeIn(`Try values for ${inputCell} largest`, '3');
  typeIn(`Try values for ${inputCell} step`, '1');
  typeIn('Watched cell', 'B1');
  fireEvent.click(card.getByRole('button', { name: /^Add (another )?rule$/ }));
}

// One rule's list item in the panel: its result view's sentence, status label and whole text.
interface PanelItem {
  readonly sentence: string | null;
  readonly status: string | null;
  readonly text: string;
}

interface PanelObserved {
  readonly panelText: string;
  readonly items: readonly PanelItem[];
  readonly runs: number;
  /** The text of the Fix_Screen that the marker-bearing draft opened (task 10.3), or '' when none opened. */
  readonly fixText: string;
}

// The top-level list items of the Rules region, one per rule (src/app/RulesPanel.tsx), read from
// each item's own result view, so a check on one rule cannot be met by another rule's text
// (PR #66 review round 2, should fix 2).
function itemsOf(region: HTMLElement): PanelItem[] {
  return [...region.querySelectorAll(':scope > ol > li')].map((item) => {
    const view = item.querySelector('.rule-result');
    return {
      sentence: view?.querySelector('.rule-sentence')?.textContent ?? null,
      status: view?.querySelector('.rule-status')?.textContent ?? null,
      text: view?.textContent ?? '',
    };
  });
}

// Task 13.10, as drawn by Requirement 32 (item 6): the items of the Overview's cover rows, in the shape of
// `itemsOf`. A cover row has no rule sentence: its cells line names cells on the sheet the map shows, and
// the map's label names that sheet, so the label and the cells line stand for the sentence. The status
// is read from the row title ("Rule 1 held" is "Holds", "Rule 2 needs a fix" is "Not run").
const COVER_STATUS: readonly [RegExp, string][] = [
  [/ broke$/, 'Broken'],
  [/ held$/, 'Holds'],
  [/ could not be tested$/, "Can't test"],
  [/ needs a fix$/, 'Not run'],
];
function overviewItemsOf(list: HTMLElement): PanelItem[] {
  const label = list.closest('.screen-card')?.querySelector('.map')?.getAttribute('aria-label') ?? '';
  return [...list.querySelectorAll(':scope > li')].map((item) => {
    const title = item.querySelector('.rt')?.textContent ?? '';
    return {
      sentence: `${label}. ${item.querySelector('.rc')?.textContent ?? ''}`,
      status: COVER_STATUS.find(([pattern]) => pattern.test(title))?.[1] ?? null,
      text: item.textContent ?? '',
    };
  });
}

async function runPanelCase(input: PanelCase): Promise<PanelObserved> {
  resetSinks();
  const counter = { runs: 0 };
  const sheet = sheetOf(input.tag);
  try {
    render(<App createService={serviceFor(input, counter)} />);
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [new File(['x'], `${markerOf(input.tag)}.xlsx`)] } });
    // Task 17.1: the bridge's Workbook summary is gone, so the load is read from the Say_Screen.
    await screen.findByRole('heading', { name: 'Say what should hold' });
    addDirectionRule('A1');
    addDirectionRule(`${sheet}_missing`);
    // Task 10.3: the marker-bearing draft opens the Fix_Screen, which shows the typed text and adds no rule.
    const fixPage = await screen.findByRole('heading', { name: 'This rule needs a fix' });
    const fixText = fixPage.parentElement?.textContent ?? '';
    fireEvent.click(screen.getByRole('button', { name: 'Back to the rules' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }));
    if (input.fault === 'none') {
      // Task 13.10 (Requirements 10.1, 10.4): the Check has ended when the Overview shows, and no rule
      // shows as not checked yet. This was the "Check rules" button coming back on the bridge.
      await waitFor(() => {
        expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/);
        expect(screen.queryByText('Not checked yet')).toBeNull();
      });
    } else {
      // A worker error stops the engine: the App drops the workbook and its rules.
      // Task 7.1, Requirement 4.5 and 4.6: the failure is a File_Problem (role alert) on the Landing, with spec 1's
      // text unchanged and a fixed Suggested_Fix after it.
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('The engine stopped because of an internal fault. Open the file again.');
    }
    // After a failure the Landing has no Rules region (task 7.1), which is the same as an empty panel:
    // no rule and no text. The no-leak checks on the sinks and the console are unchanged. On the clean
    // path the region must exist, so a vanished Rules region still fails the case.
    // Task 13.10: on the clean path the rules list is the Overview's list (`.overview-rules`), which
    // replaces the bridge's Rules region. The status is the chip's first word ("Holds, 2,000 scenarios
    // tried" is read as "Holds"), so the oracle below is unchanged. A vanished list still fails the case.
    const region = screen.queryByRole('region', { name: 'Rules' });
    const list = document.querySelector<HTMLElement>('.cover');
    // Item 7 of the PR #94 fix round 1: the text read on the clean path is the whole Overview root
    // (counts, map, broken list and Rules list), so sheet names and labels outside the list are in it.
    const root = document.querySelector<HTMLElement>('.screen-overview');
    if (input.fault === 'none') {
      if (list === null || root === null) throw new Error('the Overview is missing after a clean Check');
      return { panelText: root.textContent ?? '', items: overviewItemsOf(list), runs: counter.runs, fixText };
    }
    if (region === null) return { panelText: '', items: [], runs: counter.runs, fixText };
    return { panelText: region.textContent ?? '', items: itemsOf(region), runs: counter.runs, fixText };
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
  // Nothing reaches the console on the clean path. On a worker error, exactly the one engine
  // failure record, compared as a whole call list, so a record holding a cell address, an Error
  // object, an extra record or a missing one fails (PR #66 review round 2, blocking 2).
  for (const [name, spy] of consoleSpies) {
    if (name !== 'error' || input.fault === 'none') expect(spy.mock.calls, name).toEqual([]);
  }
  if (input.fault === 'workerError') {
    expect(consoleSpies.get('error')?.mock.calls).toEqual(WORKER_ERROR_RECORDS);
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

// On the clean path each rule's own list item shows its own result. Panel case (task 10.3): one rule,
// the valid one, on the marker sheet and Holds; the marker-bearing draft is on the Fix_Screen text
// (it was a second item with Not run before task 10.3). Bridge case: both rules, the second Not run
// (PR #66 review round 2, should fix 2).
function expectRuleItems(input: PanelCase, observed: PanelObserved, withMissing = true): void {
  const sheet = sheetOf(input.tag);
  const [valid, missing] = observed.items;
  expect(valid?.sentence).toContain(sheet);
  expect(valid?.sentence).not.toContain(`${sheet}_missing`);
  expect(valid?.status).toBe('Holds');
  if (!withMissing) {
    expect(observed.items).toHaveLength(1);
    expect(observed.fixText).toContain(`${sheet}_missing`);
    return;
  }
  expect(observed.items).toHaveLength(2);
  expect(missing?.status).toBe('Not run');
  expect(missing?.text).toContain(`${sheet}_missing`);
}

// ---- The unknown-sheet reason, through the rules store and the Step 3 bridge ----
// PR #91 fix round 1, finding 4. The Say_Screen card cannot name a sheet the workbook lacks (its sheet
// choice lists only real sheets), so the unknown-sheet reason is driven here: a Direction spec whose
// Input cell is on `${sheet}_missing` is added with `rules.add`, and the bridge's Rules_Panel runs the
// same Check. Same sinks, same console spies, same no-leak oracle as the cases above.

const SPEC_GOOD = (sheet: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet, address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } },
  watched: { sheet, address: 'B1' },
});
const SPEC_MISSING = (sheet: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: `${sheet}_missing`, address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } },
  watched: { sheet, address: 'B1' },
});

function BridgeHost({ input, counter }: { input: PanelCase; counter: { runs: number } }): React.JSX.Element {
  const [create] = useState(() => serviceFor(input, counter));
  const binding = useWorkbookService(create);
  const rules = useRules(binding);
  const model = binding.state.current === null ? null : binding.state.current.model;
  const sheet = sheetOf(input.tag);
  return (
    <div>
      <button type="button" onClick={() => binding.openFiles([new File(['x'], `${markerOf(input.tag)}.xlsx`)])}>
        open
      </button>
      <button
        type="button"
        onClick={() => {
          rules.add(SPEC_GOOD(sheet));
          rules.add(SPEC_MISSING(sheet));
        }}
      >
        add both
      </button>
      <p data-testid="loaded">{model === null ? 'no workbook' : 'workbook loaded'}</p>
      <RulesPanel rules={rules} model={model} />
    </div>
  );
}

async function runBridgeCase(input: PanelCase): Promise<PanelObserved> {
  resetSinks();
  const counter = { runs: 0 };
  try {
    render(<BridgeHost input={input} counter={counter} />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    await waitFor(() => {
      expect(screen.getByTestId('loaded').textContent).toBe('workbook loaded');
      expect(screen.getByText('There are no rules to check.')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'add both' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check rules' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Check rules' })).toBeTruthy();
      expect(screen.queryByText('Not checked yet')).toBeNull();
    });
    const region = screen.getByRole('region', { name: 'Rules' });
    return { panelText: region.textContent ?? '', items: itemsOf(region), runs: counter.runs, fixText: '' };
  } finally {
    cleanup();
  }
}

describe('Property 31, the unknown-sheet reason through the rules store and the bridge panel', () => {
  it('a Direction rule on a sheet the workbook lacks shows Not run with that sheet named, and leaks nothing', async () => {
    await fc.assert(
      fc.asyncProperty(arbPanelCase, async (generated) => {
        const input: PanelCase = { ...generated, fault: 'none' };
        const observed = await runBridgeCase(input);
        expectNoLeak(input, observed);
        expectRuleItems(input, observed);
        // The unknown sheet is named, and it is the sheet that is missing, not typed no-address text.
        expect(observed.items[1]?.text).toContain(`${sheetOf(input.tag)}_missing`);
        expect(observed.items[1]?.status).toBe('Not run');
      }),
      { numRuns: 25, examples: [[{ tag: 'abc123', fault: 'none', a1: 3 }]] },
    );
  });
});

describe(TITLE, () => {
  it('Feature: rules-check, ' + TITLE, async () => {
    await fc.assert(
      fc.asyncProperty(arbPanelCase, async (input) => {
        const observed = await runPanelCase(input);
        expectNoLeak(input, observed);
        if (input.fault === 'none') expectRuleItems(input, observed, false);
      }),
      {
        // The tasks.md minimum of 100 runs (PR #66 review round 2, blocking 1).
        numRuns: 100,
        examples: FAULTS.map((fault): [PanelCase] => [{ tag: 'abc123', fault, a1: 3 }]),
      },
    );
  });

  it('a clean case shows the marker and a Holds result on the page and still writes to no sink', async () => {
    const input: PanelCase = { tag: 'abc123', fault: 'none', a1: 3 };
    const observed = await runPanelCase(input);
    // Not vacuous: the marker sheet reaches the page through the rule and the Fix_Screen, and the valid rule ran.
    expect(observed.panelText).toContain(sheetOf(input.tag));
    expect(observed.fixText).toContain(`${sheetOf(input.tag)}_missing`);
    expect(observed.panelText).toContain('Rule 1 held'); // J3: the honesty line with "Holds" is gone
    // The scanned text is the whole Overview root, not only the cover rows: the coverage line is outside them.
    // Requirement 32, item 1: the coverage line replaced the "can be tested" count lines.
    expect(observed.panelText).toMatch(/Rules watch \d+ of the \d+ formula cells? on /);
    expectRuleItems(input, observed, false);
    expectNoLeak(input, observed);
  });

  it('the cookie and storage spies are the ones the page reaches, through window too', () => {
    resetSinks();
    window.document.cookie = 'x=1';
    window.localStorage.getItem('x');
    expect(sinks.storageTouches).toEqual(['document.cookie=x=1', 'localStorage.getItem', 'localStorage.getItem()']);
  });
});
