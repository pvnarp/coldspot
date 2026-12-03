// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient, EngineFailureError } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import { errorValueFinding } from '../model/findings';
import { describeImportRejection } from '../model/rejections';
import { describePartialLoad } from '../model/summary';
import type { CellModel, SheetModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { addRuleAndCheck, chooseStep, expectWorkbookName, findSayScreen, openSheetNotes } from '../testing/guidedFlow';
import { problemFor } from './guided/problems';
import { App } from './App';
import { FindingsPanel } from './FindingsPanel';

// PR #37 review round 1 (Codex, head 704baaa): one test per finding the code fixes, each shown to
// fail before its fix.

const PASS_WORDING = /\b(pass|passed|passes|passing|success|successful|ok|okay|verified|all clear)\b/i;

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
function book(fileName: string, sheets: SheetModel[]): WorkbookModel {
  return { fileName, date1904: false, sheets, names: [], externalLinks: [] };
}
const OLD = book('old.xlsx', [sheet('Sheet1', [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'NOW()' }])]);
// Two sheets whose names differ only in case: both fail as duplicate_name, so the load is partial.
const NEW_PARTIAL = book('new.xlsx', [sheet('Data', [num('A1', 1)]), sheet('DATA', [num('A1', 2)])]);
const PARTIAL_TEXT = describePartialLoad('new.xlsx', [
  { name: 'Data', reason: 'duplicate_name' },
  { name: 'DATA', reason: 'duplicate_name' },
]).text;
const THIRD = book('third.xlsx', [sheet('Sheet1', [num('A1', 3)])]);

// An Import_Worker that answers with the next model, at once or when the test releases it.
class ImportWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  private pending: (() => void) | undefined;
  constructor(
    private readonly model: WorkbookModel,
    private readonly hold: boolean,
  ) {}
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    const send = (): void => this.handlers?.message({ id, type: 'imported', model: this.model, notices: [] });
    if (this.hold) this.pending = send;
    else queueMicrotask(send);
  }
  release(): void {
    this.pending?.();
  }
  terminate(): void {
    this.pending = undefined;
  }
}

interface Rig {
  createService: () => WorkbookService;
  engineWorkers: FakeWorker[];
  importWorkers: ImportWorker[];
}

// A service that owns its clients, as the default service does, with fake workers.
function rig(models: WorkbookModel[], holdFrom = Number.POSITIVE_INFINITY): Rig {
  const engineWorkers: FakeWorker[] = [];
  const importWorkers: ImportWorker[] = [];
  const createService = (): WorkbookService =>
    new WorkbookService({
      engine: new EngineClient({
        createWorker: (): WorkerLike => {
          const worker = new FakeWorker();
          engineWorkers.push(worker);
          return worker;
        },
      }),
      importer: new ImportClient({
        createWorker: (): WorkerLike => {
          const index = importWorkers.length;
          const worker = new ImportWorker(models[index] ?? THIRD, index >= holdFrom);
          importWorkers.push(worker);
          return worker;
        },
      }),
      ownsEngine: true,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
  return { createService, engineWorkers, importWorkers };
}

function drop(name: string): void {
  const file = { name, size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [file] } });
}

let errorSpy: MockInstance;
let otherSpies: MockInstance[] = [];
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  otherSpies = CONSOLE_WRITERS.filter((name) => name !== 'error').map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  cleanup();
  for (const spy of otherSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  errorSpy.mockRestore();
});

describe('blocking 2: unmounting after a load stops the engine worker', () => {
  it('the app terminates the engine worker of its service on unmount, and writes no record', async () => {
    const r = rig([OLD]);
    const view = render(<App createService={r.createService} />);
    drop('old.xlsx');
    await findSayScreen();
    expect(r.engineWorkers).toHaveLength(1);
    expect(r.engineWorkers[0]?.terminated).toBe(false);
    view.unmount();
    expect(r.engineWorkers[0]?.terminated).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('a service given a shared engine does not stop it when disposed', async () => {
    const worker = new FakeWorker();
    const engine = new EngineClient({ createWorker: () => worker });
    const importer = new ImportClient({ createWorker: () => new ImportWorker(OLD, false) });
    const service = new WorkbookService({ engine, importer, readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }) });
    await service.open({ kind: 'files', files: [{ name: 'old.xlsx', size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File] });
    service.dispose();
    expect(worker.terminated).toBe(false);
  });

  it('EngineClient.close terminates the worker, rejects a request in flight, reports nothing, and a later load starts a new worker', async () => {
    const workers: FakeWorker[] = [];
    const engine = new EngineClient({
      createWorker: (): WorkerLike => {
        const worker = new FakeWorker({ onRequest: (_message, index) => (workers.length === 1 && index === 0 ? 'hold' : 'host') });
        workers.push(worker);
        return worker;
      },
    });
    // The service unsubscribes before it closes the engine; close does nothing while one listens
    // (round 2, should fix 2), so the listener is removed first, as dispose does.
    const failures: unknown[] = [];
    const off = engine.onFailure((failure) => failures.push(failure));
    const pending = engine.load(OLD, []).then(
      () => 'resolved',
      (error: unknown) => (error instanceof EngineFailureError ? 'rejected' : 'other'),
    );
    off();
    engine.close();
    expect(await pending).toBe('rejected');
    expect(workers[0]?.terminated).toBe(true);
    expect(failures).toEqual([]);
    expect(engine.state).toBe('idle');
    expect(await engine.load(OLD, [])).toMatchObject({ status: 'loaded' });
    expect(workers).toHaveLength(2);
  });
});

describe('should fix 1: a formula shows its spaces and line breaks', () => {
  it('the formula field keeps white space as written', () => {
    const formula = 'IF("A  B"="A B",1,\n1/0)';
    render(<FindingsPanel findings={[errorValueFinding({ sheet: 'S', address: 'A1' }, formula, '#DIV/0!')]} partialLoad={null} />);
    const code = screen.getByText((_content, element) => element?.getAttribute('data-field') === 'formula');
    expect(code.textContent).toBe(formula);
    expect(code.className).toBe('formula-field');
    // The class carries the behaviour: its rule in screens.css sets white-space: pre-wrap (no inline style).
    const css = readFileSync(join(process.cwd(), 'src/app/styles/screens.css'), 'utf8');
    expect(css).toMatch(/\.formula-field\s*\{[^}]*white-space:\s*pre-wrap\s*;[^}]*\}/);
  });
});

describe('should fix 2 and 4: the partial-load entry in the mounted app', () => {
  // Task 17.1 (rule of task 6.4; spec 1 3.9 and 14.6): the old case read the entry above the kept Findings
  // and the kept file name in the bridge's Workbook summary. Both are gone from Step 2: the entry now shows
  // above the Say_Screen (announced, role status), the Findings sit in the Sheet notes, and the summary
  // is retired. The opens start from Step 1, where the Drop_Zone is. The entry going away when the next
  // open starts, and the next file's own result, are asserted as before.
  it('shows above the Say_Screen, is announced, and goes when the next open starts', async () => {
    const r = rig([OLD, NEW_PARTIAL, THIRD], 2);
    render(<App createService={r.createService} />);
    drop('old.xlsx');
    await findSayScreen();
    // A Rule and a Check first, so the kept workbook has results and its Can't test Finding is in the Sheet notes.
    await addRuleAndCheck();
    chooseStep(1);
    drop('new.xlsx');
    await screen.findByTestId('partial-load-entry');
    const status = screen.getByRole('status');
    expect(within(status).getByRole('heading').textContent).toBe('new.xlsx');
    expect(status.textContent).toBe(`new.xlsx${PARTIAL_TEXT}`);
    // The kept workbook is still old.xlsx (spec 1, 1.6 and 3.8): its name shows with the Step 2 Screen,
    // and the entry sits above that Screen's heading.
    const heading = await findSayScreen();
    expectWorkbookName('old.xlsx');
    expect(status.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The retained Can't test group is still in the Sheet notes, below the partial entry (spec 1, 14.6).
    chooseStep(3);
    expectWorkbookName('old.xlsx');
    await openSheetNotes();
    const notes = await screen.findByRole('region', { name: 'Findings' });
    const entry = within(notes).getByTestId('partial-load-entry');
    const group = within(notes).getByTestId('findings-group-cannotTest');
    expect(within(group).getAllByTestId('finding-row')).toHaveLength(1);
    expect(entry.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    chooseStep(1);
    drop('third.xlsx');
    await waitFor(() => {
      expect(screen.queryByTestId('partial-load-entry')).toBeNull();
    });
    r.importWorkers[2]?.release();
    // third.xlsx has no Formula_Cell: the specific outcome is the No_Formulas File_Problem, and the
    // loaded workbook is now third.xlsx (its name shows on the Landing beside its Findings).
    const alert = await screen.findByRole('alert');
    const expectedProblem = problemFor('no_formulas');
    expect(alert.querySelector('.file-problem-text')?.textContent).toBe(`${expectedProblem.text} ${expectedProblem.fix}`);
    expectWorkbookName('third.xlsx');
  });
});

describe('should fix 3: no pass wording anywhere in the mounted app', () => {
  it('after a clean load, a partial load and a rejection', async () => {
    const r = rig([OLD, NEW_PARTIAL]);
    const { container } = render(<App createService={r.createService} />);
    expect(container.textContent).not.toMatch(PASS_WORDING);
    drop('old.xlsx');
    // The first file has a formula, so the scan covers a loaded workbook on the Say_Screen, then its
    // Findings in the Sheet notes (task 17.1: the Workbook summary and the Findings panel left Step 2).
    await findSayScreen();
    expect(container.textContent).not.toMatch(PASS_WORDING);
    await addRuleAndCheck();
    await openSheetNotes();
    expect(screen.getByRole('region', { name: 'Findings' })).toBeTruthy();
    expect(container.textContent).not.toMatch(PASS_WORDING);
    chooseStep(1);
    drop('new.xlsx');
    await screen.findByRole('status');
    expect(container.textContent).not.toMatch(PASS_WORDING);
    drop('notes.txt');
    // Wait for this rejection's own text, so the scan cannot read an earlier alert (task 7.1, fix round 1).
    const rejection = describeImportRejection({ code: 'bad_extension', received: '.txt', accepted: ['.xlsx', '.xlsm'] });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(rejection));
    expect(container.textContent).not.toMatch(PASS_WORDING);
  });

  it('after a file with no formula (the No_Formulas File_Problem on the Landing)', async () => {
    const r = rig([THIRD]);
    const { container } = render(<App createService={r.createService} />);
    drop('third.xlsx');
    await screen.findByRole('alert');
    expect(container.textContent).not.toMatch(PASS_WORDING);
  });
});

// PR #37 review round 2 (Codex, head 37b6895, scoped to the blocking 2 fix and the lockdown scan).
describe('round 2: closing the engine', () => {
  const bytes = (): Promise<{ status: 'bytes'; bytes: ArrayBuffer }> => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) });
  const file = { name: 'old.xlsx', size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
  const run = { inputs: [], outputs: [{ sheet: 'Sheet1', address: 'B1' }] };

  it('should fix 1: a disposed service answers a run with no_workbook and starts no worker', async () => {
    const workers: FakeWorker[] = [];
    const engine = new EngineClient({
      createWorker: (): WorkerLike => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const service = new WorkbookService({ engine, ownsEngine: true, importer: new ImportClient({ createWorker: () => new ImportWorker(OLD, false) }), readBytes: bytes });
    await service.open({ kind: 'files', files: [file] });
    service.dispose();
    const error: unknown = await service.runScenario(run).catch((caught: unknown) => caught);
    expect((error as { rejection?: unknown }).rejection).toEqual({ code: 'no_workbook' });
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('should fix 2: close does not stop an engine that a live service still listens to', async () => {
    const worker = new FakeWorker();
    const engine = new EngineClient({ createWorker: () => worker });
    const service = new WorkbookService({ engine, importer: new ImportClient({ createWorker: () => new ImportWorker(OLD, false) }), readBytes: bytes });
    await service.open({ kind: 'files', files: [file] });
    engine.close();
    expect(worker.terminated).toBe(false);
    expect(service.state.phase).toBe('ready');
    await expect(service.runScenario(run)).resolves.toBeDefined();
  });

  it('should fix 3: close after a failure keeps the failed state, so a run starts no worker', async () => {
    const workers: FakeWorker[] = [];
    const engine = new EngineClient({
      createWorker: (): WorkerLike => {
        const worker = new FakeWorker({ onRequest: () => 'error' });
        workers.push(worker);
        return worker;
      },
    });
    await engine.load(OLD, []).catch(() => undefined);
    expect(engine.state).toBe('failed');
    engine.close();
    expect(engine.state).toBe('failed');
    const error: unknown = await engine.runScenario(run).catch((caught: unknown) => caught);
    expect((error as { rejection?: unknown }).rejection).toEqual({ code: 'no_workbook' });
    expect(workers).toHaveLength(1);
  });
});
