import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { Finding } from '../model/findings';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { validateBinding } from '../rules/binding/validate';
import { BUNDLED_RULES } from '../rules/bundled/bundledRules';
import { AI_BUILT_CELLS } from '../rules/bundled/sampleAddresses';
import { buildCellIndex } from '../rules/cellIndex';
import type { CheckDeps, PortResult, ScenarioPort } from '../rules/check/context';
import { runCheck } from '../rules/check/runCheck';
import type { NumberFormatSource } from '../rules/number/source';
import { initialRulesState, rulesReducer } from '../rules/state/rulesState';
import type { RulesState } from '../rules/state/rulesState';
import { buildRuleView } from '../rules/view/ruleView';
import type { RuleSpec } from '../rules/types';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FLOOR_SEED } from '../testing/fixedSample';
import { createInProcessEnginePort } from '../testing/inProcessEnginePort';
import { isScannedPath } from '../testing/sourceScan';
// Task 24.3 uses the scan of task 24.1 (PR #66 review round 1, should fix 2), from its helper
// module, which declares no tests.
import { scanRulesFile } from '../testing/rulesScan';

// Task 24.3. Property 31: No Workbook_Data leaves the page.
//
// Where this runs: through Vitest in the container (`docker compose run --rm dev npm test`). The
// session that wrote it was headless, so it was not run in the Kiro IDE.
//
// What it drives: the real Check (`runCheck`), the real rules reducer (Bundled_Rules loaded for a
// sample, rules added, the Check started and its events folded), the real binding validation, the
// real rule views and sentences, and the real engine (HyperFormula) through the in-process engine
// port. Every case builds a workbook whose sheet name, text cells and text formula hold a unique
// marker, and a number format source that gives every cell a format code holding a marker. The
// workbook also has a `Tracker` sheet at the cells of the AI-built sample's Bundled_Rule, so that
// rule binds and runs, and the generated rules can include a valid Totals rule and a valid
// offsetting-pair rule on the marker sheet (PR #66 review round 1, blocking 3). Faults are injected
// at the port: it throws an Error whose text holds a library marker, rejects a run, or reports an
// engine failure. The production Rules_Panel is driven in jsdom by
// `rulesDataStaysInBrowser.panel.property.test.tsx` (blocking 1); this file shows the rules through
// the view builder the panel uses.
//
// Oracle: Vitest stubs of `fetch`, `XMLHttpRequest`, `WebSocket`, `navigator.sendBeacon`, every
// console writer and the storage APIs (`localStorage`, `sessionStorage`, `indexedDB`, `caches`,
// `document.cookie`), reset at the start of every generated case and read after it, plus the task
// 24.1 source scan of `src/rules` and the Rules_Panel files. On an injected exception the port
// counts its throws, and the console must hold exactly one record per throw.
//
// Limits: this is a Node test. The stubs see calls made through the page's globals only. No real
// Worker, network or browser is involved, so it does not prove that no Workbook_Data left the
// browser. The in-browser request observation is a Browser_Rule_Test (task 28.1), and the source
// scan reads names, not meaning (a name built at run time escapes it). The importer keeps no number
// formats today, so the format code comes from a test format source, as the Rules_Panel could one
// day be given one.

// Feature: rules-check, Property 31: No Workbook_Data leaves the page
const TITLE = 'Property 31: No Workbook_Data leaves the page';

const FAULTS = ['none', 'portThrows', 'portRejects', 'engineFails'] as const;
type PortFault = (typeof FAULTS)[number];

interface Case {
  readonly tag: string;
  readonly fault: PortFault;
  readonly a1: number;
  readonly lower: number;
  readonly upper: number;
  readonly probeMax: number;
  readonly withDirection: boolean;
  readonly withBounds: boolean;
  readonly withResort: boolean;
  readonly withBadSheet: boolean;
  readonly withTotals: boolean;
  readonly withOffsetting: boolean;
  readonly withBundled: boolean;
}

const arbCase: fc.Arbitrary<Case> = fc.record({
  tag: fc.stringMatching(/^[a-z0-9]{6}$/),
  fault: fc.constantFrom(...FAULTS),
  a1: fc.integer({ min: -50, max: 50 }),
  lower: fc.integer({ min: -100, max: 100 }),
  upper: fc.integer({ min: 100, max: 300 }),
  probeMax: fc.integer({ min: 1, max: 6 }),
  withDirection: fc.boolean(),
  withBounds: fc.boolean(),
  withResort: fc.boolean(),
  withBadSheet: fc.boolean(),
  withTotals: fc.boolean(),
  withOffsetting: fc.boolean(),
  withBundled: fc.boolean(),
});

const markerOf = (tag: string): string => `Mk_${tag}`;
const field = (tag: string, name: 'S' | 'T' | 'L' | 'F'): string => `${markerOf(tag)}_${name}`;
const libraryTextOf = (tag: string): string => `${markerOf(tag)}-LIBTEXT`;

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const text = (address: string, value: string): CellModel => ({ address, kind: 'constant', value: { type: 'text', value } });

function modelOf(input: Case): WorkbookModel {
  const sheet = field(input.tag, 'S');
  return {
    fileName: `${field(input.tag, 'F')}.xlsx`,
    date1904: false,
    sheets: [
      {
        name: sheet,
        visibility: 'visible',
        cells: [
          num('A1', input.a1),
          text('A2', field(input.tag, 'T')),
          { address: 'B1', kind: 'formula', formula: 'A1*2' },
          { address: 'B2', kind: 'formula', formula: `"${field(input.tag, 'L')}"&A2` },
          text('E1', `${field(input.tag, 'T')}_b`),
          text('E2', `${field(input.tag, 'T')}_a`),
          text('E3', `${field(input.tag, 'T')}_c`),
          // Totals: C3 is the total of the rows C1:C2.
          { address: 'C1', kind: 'formula', formula: 'A1+1' },
          { address: 'C2', kind: 'formula', formula: 'A1*3' },
          { address: 'C3', kind: 'formula', formula: 'C1+C2' },
          // Offsetting pair: D4 is the base D1 plus a refund D2 and a rebooking D3 that cancel.
          num('D1', 100),
          num('D2', -7),
          num('D3', 7),
          { address: 'D4', kind: 'formula', formula: 'D1+D2+D3' },
        ],
      },
      {
        // The cells the AI-built sample's Bundled_Rule names, so that rule binds and runs.
        name: AI_BUILT_CELLS.pay.sheet,
        visibility: 'visible',
        cells: [
          text('A1', field(input.tag, 'T')),
          num(AI_BUILT_CELLS.month1.address, 10_000_000),
          num(AI_BUILT_CELLS.month2.address, -5_000_000),
          num(AI_BUILT_CELLS.month3.address, 5_000_000),
          {
            address: AI_BUILT_CELLS.pay.address,
            kind: 'formula',
            formula: `${AI_BUILT_CELLS.month1.address}+${AI_BUILT_CELLS.month2.address}+${AI_BUILT_CELLS.month3.address}`,
          },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
}

function specsOf(input: Case): RuleSpec[] {
  const sheet = field(input.tag, 'S');
  const cell = (address: string): { sheet: string; address: string } => ({ sheet, address });
  const probe = { min: 0, max: input.probeMax, resolution: 1 };
  const specs: RuleSpec[] = [];
  if (input.withDirection) specs.push({ kind: 'direction', input: { cell: cell('A1'), probe }, watched: cell('B1') });
  if (input.withBounds) {
    specs.push({
      kind: 'bounds',
      watched: cell('B1'),
      lower: input.lower,
      upper: input.upper,
      inputs: [{ target: { sheet, range: 'A1' }, probe }],
    });
  }
  if (input.withResort) specs.push({ kind: 'unchanged', pattern: 'resort', watched: cell('B1'), sortBlock: { sheet, range: 'E1:E3' } });
  if (input.withTotals) {
    specs.push({
      kind: 'totals',
      total: cell('C3'),
      rows: [{ sheet, range: 'C1:C2' }],
      inputs: [{ target: { sheet, range: 'A1' }, probe }],
    });
  }
  if (input.withOffsetting) {
    specs.push({
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: cell('D4'),
      base: { cell: cell('D1'), probe },
      refund: cell('D2'),
      rebooking: cell('D3'),
      refundAmount: { min: 0, max: input.probeMax, resolution: 1 },
    });
  }
  if (input.withBadSheet) {
    specs.push({ kind: 'direction', input: { cell: { sheet: field(input.tag, 'S') + '_missing', address: 'A1' }, probe }, watched: cell('B1') });
  }
  // One rule that always reaches the port, so every fault is exercised.
  specs.push({ kind: 'direction', input: { cell: cell('A1'), probe }, watched: cell('B2') });
  return specs;
}

// ---- The sinks, as the page sees them ----

interface Sinks {
  fetchCalls: unknown[][];
  xhrCalls: unknown[][];
  webSocketCalls: unknown[][];
  beaconCalls: unknown[][];
  storageTouches: string[];
}

const sinks: Sinks = { fetchCalls: [], xhrCalls: [], webSocketCalls: [], beaconCalls: [], storageTouches: [] };
let consoleSpies: Map<string, MockInstance>;

// Every generated case starts with empty sinks, so a shrink is judged on its own calls only (PR #66
// review round 1, should fix 1).
function resetSinks(): void {
  sinks.fetchCalls.length = 0;
  sinks.xhrCalls.length = 0;
  sinks.webSocketCalls.length = 0;
  sinks.beaconCalls.length = 0;
  sinks.storageTouches.length = 0;
  for (const spy of consoleSpies.values()) spy.mockClear();
}

// An object that records every property read or write and every call, as a storage API would be
// used. It never holds a value.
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
  vi.stubGlobal('navigator', {
    sendBeacon: (...args: unknown[]): boolean => {
      sinks.beaconCalls.push(args);
      return true;
    },
  });
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB', 'caches']) vi.stubGlobal(name, storageStub(name));
  vi.stubGlobal('document', {
    get cookie(): string {
      sinks.storageTouches.push('document.cookie');
      return '';
    },
    set cookie(_value: string) {
      sinks.storageTouches.push('document.cookie=');
    },
  });
  resetSinks();
});
afterEach(() => {
  for (const spy of consoleSpies.values()) spy.mockRestore();
  vi.unstubAllGlobals();
});

function textOf(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown): unknown => {
    if (item instanceof Error) return { name: item.name, message: item.message, stack: item.stack };
    if (typeof item === 'function') return String(item);
    return item;
  });
}

// ---- One case ----

interface Observed {
  readonly state: RulesState;
  readonly end: string;
  readonly pageText: string;
  readonly portCalls: number;
  readonly portThrows: number;
  readonly bundledAtLoad: readonly RuleSpec[];
  readonly bound: readonly boolean[];
  readonly sentences: string[];
}

function faultyPort(inner: ScenarioPort, input: Case, counter: { calls: number; throws: number }): ScenarioPort {
  return {
    run: (request: ScenarioRequest): Promise<PortResult> => {
      counter.calls += 1;
      switch (input.fault) {
        case 'portThrows':
          counter.throws += 1;
          return Promise.reject(new Error(libraryTextOf(input.tag)));
        case 'portRejects':
          return Promise.resolve({ kind: 'rejected', rejection: { code: 'no_workbook' } });
        case 'engineFails':
          return Promise.resolve({ kind: 'engineFailed' });
        case 'none':
          return inner.run(request);
      }
    },
  };
}

async function runCase(input: Case): Promise<Observed> {
  resetSinks();
  const model = modelOf(input);
  const index = buildCellIndex(model);
  const engine = await createInProcessEnginePort(model);
  try {
    const fmt: NumberFormatSource = { formatOf: (): string => `"${field(input.tag, 'F')} "0.00` };
    const counter = { calls: 0, throws: 0 };
    let state = rulesReducer(initialRulesState, {
      type: 'workbookChanged',
      key: model,
      ...(input.withBundled ? { sampleId: 'commission-ai-built' as const } : {}),
    });
    // The Bundled_Rules as loaded, before any rule is added (PR #66 review round 1, blocking 3).
    const bundledAtLoad = state.rules.map((entry) => entry.rule.spec);
    for (const spec of specsOf(input)) state = rulesReducer(state, { type: 'ruleAdded', spec });
    state = rulesReducer(state, { type: 'checkStarted' });
    const checkId = state.check?.id ?? 0;
    let now = 0;
    const deps: CheckDeps = {
      port: faultyPort(engine.port, input, counter),
      index,
      config: { probeBudget: 40, narrowingCap: 40 },
      clock: () => (now += 10),
      yieldToPage: () => Promise.resolve(),
      untilNotLoading: () => Promise.resolve(),
      isLoading: () => false,
      isCurrent: () => true,
      isCheckCurrent: () => true,
      report: (event) => {
        state = rulesReducer(state, event);
      },
      checkId,
    };
    const end = await runCheck(deps, state.rules.map((entry) => entry.rule));
    // Show the rules, as the Rules_Panel does.
    const findings: readonly Finding[] = engine.findings;
    const bindings = state.rules.map((entry) => validateBinding(entry.rule.spec, index));
    const views = state.rules.map((entry, at) => {
      const bound = bindings[at];
      return buildRuleView(entry.rule, entry.result, bound?.ok === true ? bound.binding : undefined, findings, fmt);
    });
    return {
      state,
      end,
      pageText: textOf(views),
      portCalls: counter.calls,
      portThrows: counter.throws,
      bundledAtLoad,
      bound: bindings.map((bound) => bound.ok),
      sentences: views.flatMap((view) => (view.sentence === null ? [] : [view.sentence])),
    };
  } finally {
    engine.close();
  }
}

function expectNoLeak(input: Case, observed: Observed): void {
  const marker = markerOf(input.tag);
  const libraryText = libraryTextOf(input.tag);

  // No request of any kind. (Spec 1's sample load is not part of a Check, so fetch stays at zero.)
  expect(sinks.fetchCalls).toEqual([]);
  expect(sinks.xhrCalls).toEqual([]);
  expect(sinks.webSocketCalls).toEqual([]);
  expect(sinks.beaconCalls).toEqual([]);
  // No storage API is touched.
  expect(sinks.storageTouches).toEqual([]);

  // The Bundled_Rule of the sample is loaded before any rule is added, and only then.
  const bundled = BUNDLED_RULES.filter((entry) => entry.sampleId === 'commission-ai-built').map((entry) => entry.spec);
  expect(observed.bundledAtLoad).toEqual(input.withBundled ? bundled : []);

  // Console: only console.error, and exactly one record of an error category and code per exception
  // the port threw, as the port counted them (PR #66 review round 1, should fix 2). The other faults
  // write nothing.
  for (const [name, spy] of consoleSpies) {
    if (name !== 'error') expect(spy.mock.calls).toEqual([]);
  }
  const records = consoleSpies.get('error')?.mock.calls ?? [];
  if (input.fault === 'portThrows') expect(observed.portThrows).toBeGreaterThan(0);
  else expect(observed.portThrows).toBe(0);
  expect(records).toEqual(Array.from({ length: observed.portThrows }, () => [{ category: 'rules', code: 'rules_exception' }]));
  const written = textOf([...consoleSpies.values()].map((spy) => spy.mock.calls));
  expect(written).not.toContain(marker);
  expect(written).not.toContain('LIBTEXT');

  // Library text never reaches a result or the page, and an exception gives Not_Run.
  expect(textOf(observed.state)).not.toContain(libraryText);
  expect(observed.pageText).not.toContain(libraryText);
  if (input.fault === 'portThrows') {
    expect(observed.end).toBe('finished');
    const statuses = observed.state.rules.flatMap((entry) => (entry.result === null ? [] : [entry.result.status]));
    expect(statuses).toContain('notRun');
    expect(statuses).not.toContain('holds');
    expect(statuses).not.toContain('broken');
  }
  if (input.fault === 'engineFails') expect(observed.end).toBe('engineFailed');
  if (input.fault === 'none') expect(observed.end).toBe('finished');
  expect(observed.portCalls).toBeGreaterThan(0);
}

const exampleOf = (fault: PortFault): [Case] => [
  {
    tag: 'abc123',
    fault,
    a1: 3,
    lower: 0,
    upper: 100,
    probeMax: 4,
    withDirection: true,
    withBounds: true,
    withResort: true,
    withBadSheet: true,
    withTotals: true,
    withOffsetting: true,
    withBundled: true,
  },
];

describe(TITLE, () => {
  it('Feature: rules-check, ' + TITLE, async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async (input) => {
        const observed = await runCase(input);
        expectNoLeak(input, observed);
      }),
      { numRuns: 100, examples: FAULTS.map(exampleOf) },
    );
  });

  it('a clean case puts the markers on the page and still writes to no sink', async () => {
    const [input] = exampleOf('none');
    const observed = await runCase(input);
    // Not vacuous: the sheet marker and the format code marker reach the page text the panel shows.
    expect(observed.pageText).toContain(field(input.tag, 'S'));
    expect(observed.sentences.some((sentence) => sentence.includes(field(input.tag, 'F')))).toBe(true);
    // The Bundled_Rule, then the seven generated rules. Every rule but the missing-sheet one binds,
    // so the bundled offsetting rule, the Totals rule and the offsetting rule really ran.
    const kinds = observed.state.rules.map((entry) => entry.rule.spec.kind);
    expect(kinds).toEqual(['unchanged', 'direction', 'bounds', 'unchanged', 'totals', 'unchanged', 'direction', 'direction']);
    expect(observed.bound).toEqual([true, true, true, true, true, true, false, true]);
    const statuses = observed.state.rules.map((entry) => entry.result?.status);
    expect(statuses.filter((_, at) => observed.bound[at] === true).every((status) => status === 'holds' || status === 'broken')).toBe(true);
    // Every rule got a result, and the missing-sheet rule ended Not_Run (PR #66 review round 2,
    // should fix 1).
    expect(observed.state.rules.every((entry) => entry.result !== null)).toBe(true);
    expect(statuses[observed.bound.indexOf(false)]).toBe('notRun');
    expectNoLeak(input, observed);
  });

  it('each case starts with empty sinks, so an earlier case cannot fail a later one', async () => {
    // A touch left by an earlier case, as a failing case would leave it before a shrink.
    sinks.storageTouches.push('localStorage.setItem');
    sinks.fetchCalls.push(['left over']);
    const [input] = exampleOf('none');
    expectNoLeak(input, await runCase(input));
  });

  it('the fixed-seed sample reaches every fault, whatever the random seed', async () => {
    const perFault = new Map<PortFault, number>();
    for (const input of fc.sample(arbCase, { seed: FLOOR_SEED, numRuns: 100 })) {
      const observed = await runCase(input);
      expectNoLeak(input, observed);
      perFault.set(input.fault, (perFault.get(input.fault) ?? 0) + 1);
    }
    for (const fault of FAULTS) expect(perFault.get(fault) ?? 0).toBeGreaterThanOrEqual(5);
  });
});

// ---- The source scan half of the oracle ----

const RULES_DIR = 'src/rules/';
const PANEL_FILES: readonly string[] = [
  'src/app/RulesPanel.tsx',
  'src/app/RuleEditor.tsx',
  'src/app/RuleResultView.tsx',
  'src/app/useRules.ts',
];
function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

describe(TITLE + ': source scan', () => {
  it('src/rules and the Rules_Panel files hold none of the forbidden APIs, console calls or dynamic imports', () => {
    const root = process.cwd();
    const files = listFiles(join(root, 'src'))
      .map((path) => relative(root, path).split(sep).join('/'))
      .filter((file) => isScannedPath(file) && (file.startsWith(RULES_DIR) || PANEL_FILES.includes(file)))
      .sort();
    expect(files.length).toBeGreaterThan(30);
    expect(files).toEqual(expect.arrayContaining([...PANEL_FILES, 'src/rules/check/runCheck.ts']));
    const found = files.flatMap((file) =>
      scanRulesFile(file, readFileSync(join(root, file), 'utf8')).map((v) => `${file}:${v.line}: ${v.rule}`),
    );
    expect(found).toEqual([]);
  });

  it('catches a planted violation of each kind with the 24.1 scan', () => {
    const rulesOf = (source: string): string[] => scanRulesFile('src/rules/state/x.ts', source).map((v) => v.rule);
    expect(rulesOf('localStorage.setItem(a, b);')).toEqual(['storage or download API']);
    expect(rulesOf("const c = document['cookie'];")).toEqual(['storage or download API']);
    expect(rulesOf('navigator.sendBeacon(u, d);')).toEqual(['sendBeacon']);
    expect(rulesOf('// localStorage and caches in a comment')).toEqual([]);
    expect(rulesOf('fetch(u);')).toEqual(['fetch(']);
    expect(rulesOf('console.log(1);')).toEqual(['console.']);
    expect(rulesOf('await import(name);')).toEqual(['forbidden import', 'dynamic import(']);
  });
});
