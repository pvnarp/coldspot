// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { initialWorkbookState, workbookReducer } from '../client/workbookState';
import type { WorkbookState } from '../client/workbookState';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { BytesOutcome } from '../client/boundedBytes';
import {
  cannotTestFinding,
  circularReferenceFinding,
  errorValueFinding,
  lookupWarningFinding,
  macrosFinding,
  nameConflictFinding,
  pivotTableFinding,
} from '../model/findings';
import type { Finding } from '../model/findings';
import { NO_FINDINGS_MESSAGE } from '../model/findingsView';
import type { EngineFailure, ImportRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import { describePartialLoad } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker, restoreFailingEngine } from '../testing/fakeWorker';
import type { FakeWorkerOptions } from '../testing/fakeWorker';
import { FindingsPanel } from './FindingsPanel';
import { MessageBanner } from './MessageBanner';

afterEach(cleanup);

// Words that would make a Finding look like a success (14.5).
const PASS_WORDING = /\b(pass|passed|passes|passing|success|successful|ok|okay|verified|all clear)\b/i;

function texts(elements: Iterable<Element>): string[] {
  return [...elements].map((element) => element.textContent ?? '');
}

function groupIds(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-testid^="findings-group-"]')].map((e) => e.getAttribute('data-testid') ?? '');
}

function group(container: HTMLElement, kind: string): HTMLElement {
  const found = container.querySelector(`[data-testid="findings-group-${kind}"]`);
  if (found === null) throw new Error(`no group ${kind}`);
  return found as HTMLElement;
}

function rowFields(row: Element): string[] {
  return texts(row.querySelectorAll('[data-field]'));
}

const LOOKUP_CELL = { sheet: 'Sales', address: 'B2' };
const LOOKUP_FORMULA = 'LOOKUP(A1,C1:C3)';

describe('FindingsPanel', () => {
  it('shows exactly the no-Findings text, and no group, for a loaded workbook with no Findings', () => {
    const { container } = render(<FindingsPanel findings={[]} partialLoad={null} />);
    expect(texts(container.querySelectorAll('[data-testid="no-findings"]'))).toEqual([
      'No Findings were found. This does not mean any rule has been tested.',
    ]);
    expect(NO_FINDINGS_MESSAGE).toBe('No Findings were found. This does not mean any rule has been tested.');
    expect(groupIds(container)).toEqual([]);
  });

  it('shows no text at all when no workbook is loaded (the empty state has no wording in the spec)', () => {
    const { container } = render(<FindingsPanel findings={null} partialLoad={null} />);
    expect(container.textContent).toBe('');
  });

  it('does not show the no-Findings text when there are Findings', () => {
    const { container } = render(<FindingsPanel findings={[macrosFinding()]} partialLoad={null} />);
    expect(container.querySelector('[data-testid="no-findings"]')).toBeNull();
  });

  const everyKind: Finding[] = [
    macrosFinding(),
    nameConflictFinding('TRUE', null),
    circularReferenceFinding([{ cell: { sheet: 'Sales', address: 'A1' }, formula: 'A1' }]),
    errorValueFinding({ sheet: 'Sales', address: 'C3' }, '1/0', '#DIV/0!'),
    lookupWarningFinding(LOOKUP_CELL, LOOKUP_FORMULA, ['LOOKUP']),
    cannotTestFinding(LOOKUP_CELL, LOOKUP_FORMULA, { type: 'unsupportedFunction', functions: ['LOOKUP'] }),
  ];

  it('lists the groups in the fixed order whatever the order of the Findings, with the 14.3 names', () => {
    const { container } = render(<FindingsPanel findings={everyKind} partialLoad={null} />);
    expect(groupIds(container)).toEqual([
      'findings-group-cannotTest',
      'findings-group-lookupWarning',
      'findings-group-errorValue',
      'findings-group-circularReference',
      'findings-group-nameConflict',
      'findings-group-outOfScope',
    ]);
    expect(texts(container.querySelectorAll('h3'))).toEqual([
      'cannot test',
      'lookup warning',
      'error value',
      'circular reference',
      'name conflict',
      'out of scope',
    ]);
  });

  it('shows only the groups that have rows', () => {
    const { container } = render(<FindingsPanel findings={[macrosFinding(), errorValueFinding({ sheet: 'S', address: 'A1' }, '1/0', '#DIV/0!')]} partialLoad={null} />);
    expect(groupIds(container)).toEqual(['findings-group-errorValue', 'findings-group-outOfScope']);
  });

  it('shows sheet, address, formula and message of a cell row, in that order', () => {
    const finding = errorValueFinding({ sheet: 'Q1 plan', address: 'C3' }, '1/0', '#DIV/0!');
    const { container } = render(<FindingsPanel findings={[finding]} partialLoad={null} />);
    const rows = container.querySelectorAll('[data-testid="findings-group-errorValue"] [data-testid="finding-row"]');
    expect(rows).toHaveLength(1);
    expect(rowFields(rows[0] as Element)).toEqual([
      'Q1 plan',
      'C3',
      '1/0',
      'This cell shows #DIV/0!, which means this cell or a cell it depends on has a division by zero error.',
    ]);
  });

  it('shows a cell with two kinds of Finding once in each group, each row with its own message', () => {
    const { container } = render(<FindingsPanel findings={everyKind} partialLoad={null} />);
    const cannot = group(container, 'cannotTest').querySelectorAll('[data-testid="finding-row"]');
    const warning = group(container, 'lookupWarning').querySelectorAll('[data-testid="finding-row"]');
    expect(cannot).toHaveLength(1);
    expect(warning).toHaveLength(1);
    const cannotMessage = cannotTestFinding(LOOKUP_CELL, LOOKUP_FORMULA, { type: 'unsupportedFunction', functions: ['LOOKUP'] }).message;
    expect(rowFields(cannot[0] as Element)).toEqual(['Sales', 'B2', LOOKUP_FORMULA, cannotMessage]);
    expect(rowFields(warning[0] as Element)).toEqual([
      'Sales',
      'B2',
      LOOKUP_FORMULA,
      'The result of this LOOKUP lookup depends on the order of the data, so a person should check it.',
    ]);
    expect(cannotMessage).not.toBe(rowFields(warning[0] as Element)[3]);
  });

  it('shows one row per cannot-test reason of a cell, in the order of 9.2, and does not merge them', () => {
    // Given out of order: the view sorts them by rank (upstream 13, volatile 9, unparsable 1).
    const findings = [
      cannotTestFinding({ sheet: 'S', address: 'A1' }, 'F()', { type: 'upstream', upstream: { sheet: 'S', address: 'Z9' } }),
      cannotTestFinding({ sheet: 'S', address: 'A1' }, 'F()', { type: 'volatile', functions: ['NOW'] }),
      cannotTestFinding({ sheet: 'S', address: 'A1' }, 'F()', { type: 'unparsable' }),
    ];
    const { container } = render(<FindingsPanel findings={findings} partialLoad={null} />);
    const rows = group(container, 'cannotTest').querySelectorAll('[data-testid="finding-row"]');
    expect(rows.length).toBe(3);
    expect(texts([...rows].map((row) => row.querySelector('[data-field="message"]') as Element))).toEqual([
      findings[2]?.message,
      findings[1]?.message,
      findings[0]?.message,
    ]);
    for (const row of rows) expect(texts(row.querySelectorAll('[data-field="address"]'))).toEqual(['A1']);
  });

  it('shows a circular reference as its cells and one message, a name conflict and an out-of-scope notice with their messages', () => {
    const findings = [
      circularReferenceFinding([
        { cell: { sheet: 'Sales', address: 'A1' }, formula: 'B1' },
        { cell: { sheet: 'Sales', address: 'B1' }, formula: 'A1' },
      ]),
      nameConflictFinding('FALSE', 'Sales'),
      pivotTableFinding('Sales'),
    ];
    const { container } = render(<FindingsPanel findings={findings} partialLoad={null} />);
    const circle = group(container, 'circularReference');
    expect(texts(circle.querySelectorAll('[data-field="cell"]'))).toEqual(['Sales A1 B1', 'Sales B1 A1']);
    expect(texts(circle.querySelectorAll(':scope > ul > li > [data-field="message"]'))).toEqual([findings[0]?.message]);
    expect(rowFields(group(container, 'nameConflict').querySelector('[data-testid="finding-row"]') as Element)).toEqual([
      'FALSE',
      'Sales',
      findings[1]?.message,
    ]);
    expect(rowFields(group(container, 'outOfScope').querySelector('[data-testid="finding-row"]') as Element)).toEqual([
      'Sales',
      'Sheet "Sales" has a pivot table. Coldspot does not test pivot tables.',
    ]);
  });

  it('shows the partial-load entry above every group, with the file name and the message text', () => {
    const partial = describePartialLoad('new.xlsx', [{ name: 'Big', reason: 'too_large' }]);
    const { container } = render(<FindingsPanel findings={everyKind} partialLoad={partial} />);
    const sections = [...container.querySelectorAll('section[data-testid]')].map((e) => e.getAttribute('data-testid'));
    expect(sections).toEqual([
      'partial-load-entry',
      'findings-group-cannotTest',
      'findings-group-lookupWarning',
      'findings-group-errorValue',
      'findings-group-circularReference',
      'findings-group-nameConflict',
      'findings-group-outOfScope',
    ]);
    const entry = container.querySelector('[data-testid="partial-load-entry"]') as Element;
    expect(texts(entry.querySelectorAll('h3, p'))).toEqual([
      'new.xlsx',
      'The file "new.xlsx" was loaded only in part, so it was not opened. This sheet did not load: "Big" (the sheet is too large to load).',
    ]);
  });

  it('shows the partial-load entry with no workbook loaded, and no no-Findings text', () => {
    const partial = describePartialLoad('new.xlsx', [{ name: 'Big', reason: 'too_large' }]);
    const { container } = render(<FindingsPanel findings={null} partialLoad={partial} />);
    expect(container.querySelector('[data-testid="partial-load-entry"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="no-findings"]')).toBeNull();
  });

  it('keeps the partial-load entry in the state until the next open starts, then drops it', () => {
    const partial = describePartialLoad('new.xlsx', [{ name: 'Big', reason: 'too_large' }]);
    const loaded = workbookReducer(initialWorkbookState, {
      type: 'loaded',
      workbook: {
        summary: { fileName: 'old.xlsx', sheets: [] },
        findings: [macrosFinding()],
        model: { fileName: 'old.xlsx', date1904: false, sheets: [], names: [], externalLinks: [] },
      },
    });
    const withPartial = workbookReducer(loaded, { type: 'partial', partialLoad: partial });
    const view = (state: WorkbookState): React.JSX.Element => (
      <FindingsPanel findings={state.current?.findings ?? null} partialLoad={state.partialLoad} />
    );
    const first = render(view(withPartial));
    expect(first.container.querySelector('[data-testid="partial-load-entry"]')).not.toBeNull();
    // The kept workbook's Findings are still listed below the entry.
    expect(groupIds(first.container)).toEqual(['findings-group-outOfScope']);
    first.unmount();
    // Another rejection does not drop it: only the start of an open does.
    const afterRejection = workbookReducer(withPartial, { type: 'importRejected', rejection: { code: 'empty' } });
    const second = render(view(afterRejection));
    expect(second.container.querySelector('[data-testid="partial-load-entry"]')).not.toBeNull();
    second.unmount();
    const afterOpen = workbookReducer(withPartial, { type: 'openStarted' });
    const third = render(view(afterOpen));
    expect(third.container.querySelector('[data-testid="partial-load-entry"]')).toBeNull();
    expect(groupIds(third.container)).toEqual(['findings-group-outOfScope']);
  });

  it('shows no pass wording in any rendering of the panel', () => {
    const partial = describePartialLoad('new.xlsx', [{ name: 'Big', reason: 'too_large' }]);
    const a = render(<FindingsPanel findings={everyKind} partialLoad={partial} />);
    expect(a.container.textContent).not.toMatch(PASS_WORDING);
    a.unmount();
    const b = render(<FindingsPanel findings={[]} partialLoad={null} />);
    expect(b.container.textContent).not.toMatch(PASS_WORDING);
  });
});

describe('MessageBanner: import rejections', () => {
  const cases: [ImportRejection, string][] = [
    [{ code: 'bad_extension', received: '.xls', accepted: ['.xlsx', '.xlsm'] }, 'Only .xlsx and .xlsm files can be opened. This file is .xls.'],
    [{ code: 'bad_extension', received: 'no extension', accepted: ['.xlsx', '.xlsm'] }, 'Only .xlsx and .xlsm files can be opened. This file has no extension.'],
    [{ code: 'not_workbook' }, 'The content is not a supported workbook.'],
    [{ code: 'unreadable' }, 'The file could not be read.'],
    [{ code: 'password_protected' }, 'Password-protected files are not supported.'],
    [{ code: 'too_large', bytes: 13107200, limitBytes: 10485760 }, 'This file is 12.50 MiB (13 107 200 bytes). The limit is 10 MiB (10 485 760 bytes).'],
    [{ code: 'empty' }, 'The workbook is empty.'],
    [{ code: 'multiple_files', count: 2 }, 'Only one workbook can be opened at a time.'],
    [{ code: 'import_timeout', limitMs: 30000 }, 'The file took too long to read (more than 30 seconds).'],
    [{ code: 'read_timeout', step: 'reading the file', limitMs: 15000 }, 'Stopped reading the file: it took longer than 15 seconds. You can open the file again.'],
    [{ code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 }, 'Stopped fetching the sample: it took longer than 15 seconds. You can select the sample again.'],
    [{ code: 'fetch_failed', step: 'fetching the sample' }, 'Stopped fetching the sample: the request failed. You can select the sample again.'],
  ];

  it.each(cases)('%j shows its message', (rejection, text) => {
    const { container } = render(<MessageBanner rejection={rejection} engineFailure={null} />);
    expect(texts(container.querySelectorAll('[role="alert"]'))).toEqual([text]);
    expect(container.textContent).not.toMatch(PASS_WORDING);
  });

  it('names the step of the read, fetch and import cases', () => {
    const named = (rejection: ImportRejection): string => render(<MessageBanner rejection={rejection} engineFailure={null} />).container.textContent ?? '';
    expect(named({ code: 'read_timeout', step: 'reading the file', limitMs: 15000 })).toContain('reading the file');
    expect(named({ code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 })).toContain('fetching the sample');
    expect(named({ code: 'fetch_failed', step: 'fetching the sample' })).toContain('fetching the sample');
    expect(named({ code: 'import_timeout', limitMs: 30000 })).toContain('read');
  });

  it('renders nothing with no message', () => {
    const { container } = render(<MessageBanner rejection={null} engineFailure={null} />);
    expect(container.textContent).toBe('');
  });
});

describe('MessageBanner: engine failures', () => {
  const cases: [EngineFailure, string][] = [
    [{ kind: 'worker_error' }, 'The engine stopped because of an internal fault. Open the file again.'],
    [{ kind: 'fault', code: 'load_exception' }, 'The engine stopped because of an internal fault. Open the file again.'],
    [{ kind: 'fault', code: 'restore_exception' }, 'The engine stopped because of an internal fault. Open the file again.'],
    [{ kind: 'worker_terminated' }, 'The engine stopped because its worker ended unexpectedly. Open the file again.'],
    [{ kind: 'timeout', afterMs: 10000 }, 'The engine stopped because it did not answer within 10 seconds. Open the file again.'],
    [
      { kind: 'unsupported_browser', missing: 'Web Workers' },
      'The engine could not start because this browser does not support Web Workers. Open the file again in a browser that supports Web Workers.',
    ],
  ];

  it.each(cases)('%j shows its message', (failure, text) => {
    const { container } = render(<MessageBanner rejection={null} engineFailure={failure} />);
    expect(texts(container.querySelectorAll('[role="alert"]'))).toEqual([text]);
    expect(container.textContent).not.toMatch(PASS_WORDING);
  });

  it('names Web Workers for the unsupported browser and asks to open the file again for the rest', () => {
    render(<MessageBanner rejection={null} engineFailure={{ kind: 'unsupported_browser', missing: 'Web Workers' }} />);
    expect(screen.getByRole('alert').textContent).toContain('Web Workers');
    cleanup();
    render(<MessageBanner rejection={null} engineFailure={{ kind: 'fault', code: 'run_exception' }} />);
    expect(screen.getByRole('alert').textContent).toContain('Open the file again.');
  });

  it('shows the engine failure and not a rejection if a caller passes both', () => {
    const { container } = render(<MessageBanner rejection={{ code: 'empty' }} engineFailure={{ kind: 'worker_error' }} />);
    expect(texts(container.querySelectorAll('[role="alert"]'))).toEqual(['The engine stopped because of an internal fault. Open the file again.']);
  });
});

// The banner and the panel as the page binds them to the service state (24.3 does the binding).
function Screen({ state }: { state: WorkbookState }): React.JSX.Element {
  return (
    <>
      <MessageBanner rejection={state.rejection} engineFailure={state.engineFailure} />
      <FindingsPanel findings={state.current?.findings ?? null} partialLoad={state.partialLoad} />
    </>
  );
}

class FakeImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  private terminated = false;
  private readonly model: WorkbookModel;
  private readonly notices: Finding[];
  constructor(model: WorkbookModel, notices: Finding[]) {
    this.model = model;
    this.notices = notices;
  }
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => {
      if (!this.terminated) this.handlers?.message({ id, type: 'imported', model: this.model, notices: this.notices });
    });
  }
  terminate(): void {
    this.terminated = true;
  }
}

const MODEL: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  names: [],
  externalLinks: [],
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
        { address: 'B1', kind: 'formula', formula: 'A1+1' },
      ],
    },
  ],
};

const RUN: ScenarioRequest = {
  inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }],
  outputs: [{ sheet: 'Sheet1', address: 'B1' }],
};

function serviceRig(engineOptions: (generation: number) => FakeWorkerOptions): WorkbookService {
  let generation = 0;
  const engine = new EngineClient({
    createWorker: (): WorkerLike => {
      generation += 1;
      return new FakeWorker(engineOptions(generation));
    },
  });
  const importer = new ImportClient({ createWorker: (): WorkerLike => new FakeImportWorker(MODEL, [pivotTableFinding('Sheet1')]) });
  const readBytes = (): Promise<BytesOutcome> => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) });
  return new WorkbookService({ engine, importer, readBytes });
}

function fakeFile(name: string): File {
  return { name, size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
}

const GENERIC_FAULT = 'The engine stopped because of an internal fault. Open the file again.';

describe('the banner for an engine failure during a load and during a Scenario_Run (13.6)', () => {
  let spies: MockInstance[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    spies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
  });
  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
    vi.useRealTimers();
  });

  function fault(code: string): FakeWorkerOptions {
    return {
      onRequest: (message) => ({ respond: { id: (message as { id: number }).id, type: 'fault', fault: { category: 'engine', code } } }),
    };
  }
  function faultOnRun(code: string): FakeWorkerOptions {
    return {
      onRequest: (message, index) =>
        index === 1 ? { respond: { id: (message as { id: number }).id, type: 'fault', fault: { category: 'engine', code } } } : 'host',
    };
  }

  function showState(service: WorkbookService): { banner: string[]; text: string; groups: string[] } {
    const view = render(<Screen state={service.state} />);
    const result = {
      banner: texts(view.container.querySelectorAll('[role="alert"]')),
      text: view.container.textContent ?? '',
      groups: groupIds(view.container),
    };
    view.unmount();
    return result;
  }

  const failedRun = async (service: WorkbookService): Promise<void> => {
    await service.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    // A loaded workbook with a Finding is on screen before the run fails.
    expect(showState(service).groups).toEqual(['findings-group-outOfScope']);
    await service.runScenario(RUN).then(
      () => undefined,
      () => undefined,
    );
  };

  it('a real restore failure on the run path (restore_exception) shows the generic fault text and an empty screen', async () => {
    const service = serviceRig((g) => (g === 1 ? { engine: restoreFailingEngine('throws') } : {}));
    await failedRun(service);
    expect(service.state.engineFailure).toEqual({ kind: 'fault', code: 'restore_exception' });
    expect(showState(service)).toEqual({ banner: [GENERIC_FAULT], text: GENERIC_FAULT, groups: [] });
  });

  it('a restore that leaves a cell different shows the same text', async () => {
    const service = serviceRig((g) => (g === 1 ? { engine: restoreFailingEngine('differs') } : {}));
    await failedRun(service);
    expect(showState(service)).toEqual({ banner: [GENERIC_FAULT], text: GENERIC_FAULT, groups: [] });
  });

  it('a fault on the load path shows the same text, and the same form as the run case', async () => {
    const service = serviceRig((g) => (g === 1 ? fault('load_exception') : {}));
    await service.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    expect(service.state.engineFailure).toEqual({ kind: 'fault', code: 'load_exception' });
    expect(showState(service)).toEqual({ banner: [GENERIC_FAULT], text: GENERIC_FAULT, groups: [] });
  });

  it.each(['run_exception', 'restore_exception'])('a %s fault answer to a run shows the generic text', async (code) => {
    const service = serviceRig((g) => (g === 1 ? faultOnRun(code) : {}));
    await failedRun(service);
    expect(showState(service)).toEqual({ banner: [GENERIC_FAULT], text: GENERIC_FAULT, groups: [] });
  });

  it('a worker error during a run and during a load show the generic text', async () => {
    const duringRun = serviceRig((g) => (g === 1 ? { onRequest: (_m, index) => (index === 1 ? 'error' : 'host') } : {}));
    await failedRun(duringRun);
    expect(showState(duringRun)).toEqual({ banner: [GENERIC_FAULT], text: GENERIC_FAULT, groups: [] });
    const duringLoad = serviceRig(() => ({ onRequest: () => 'error' }));
    await duringLoad.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    expect(showState(duringLoad)).toEqual({ banner: [GENERIC_FAULT], text: GENERIC_FAULT, groups: [] });
  });

  it('no answer to a run in 10 000 ms shows the timeout text, and the same for a load', async () => {
    const timeout = 'The engine stopped because it did not answer within 10 seconds. Open the file again.';
    const duringRun = serviceRig((g) => (g === 1 ? { onRequest: (_m, index) => (index === 1 ? 'silent' : 'host') } : {}));
    await duringRun.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    const run = duringRun.runScenario(RUN).then(
      () => undefined,
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(10000);
    await run;
    expect(showState(duringRun)).toEqual({ banner: [timeout], text: timeout, groups: [] });

    const duringLoad = serviceRig(() => ({ onRequest: () => 'silent' }));
    const opened = duringLoad.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10000);
    await opened;
    expect(showState(duringLoad)).toEqual({ banner: [timeout], text: timeout, groups: [] });
  });

  it('a worker termination shows its specific text', () => {
    // EngineClient reports a termination as a worker error (an error event), so the page text for
    // it is the generic one above. The terminated kind is formatted from a failure value.
    const { container } = render(<MessageBanner rejection={null} engineFailure={{ kind: 'worker_terminated' }} />);
    expect(texts(container.querySelectorAll('[role="alert"]'))).toEqual([
      'The engine stopped because its worker ended unexpectedly. Open the file again.',
    ]);
  });

  it('shows no pass wording anywhere in the rendered failure screens', async () => {
    const service = serviceRig((g) => (g === 1 ? { engine: restoreFailingEngine('throws') } : {}));
    await failedRun(service);
    expect(showState(service).text).not.toMatch(PASS_WORDING);
  });

  it('an import rejection keeps the workbook on screen under the message', async () => {
    const service = serviceRig(() => ({}));
    await service.open({ kind: 'files', files: [fakeFile('a.xlsx')] });
    await service.open({ kind: 'files', files: [fakeFile('a.xlsx'), fakeFile('b.xlsx')] });
    const shown = showState(service);
    expect(shown.banner).toEqual(['Only one workbook can be opened at a time.']);
    expect(shown.groups).toEqual(['findings-group-outOfScope']);
    expect(shown.text.startsWith('Only one workbook can be opened at a time.')).toBe(true);
  });
});
