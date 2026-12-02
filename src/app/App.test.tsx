// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { OpenSource } from '../client/WorkbookService';
import { checkExtension } from '../import/precheck';
import { describeImportRejection } from '../model/rejections';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { HERO_SAMPLE_ID, SAMPLE_WORKBOOKS } from '../samples/manifest';
import { FakeWorker } from '../testing/fakeWorker';
import type { FakeAction } from '../testing/fakeWorker';
import { App } from './App';

const NO_FINDINGS = 'No Findings were found. This does not mean any rule has been tested.';
const WORKER_ERROR_TEXT = 'The engine stopped because of an internal fault. Open the file again.';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function book(fileName: string, cells: CellModel[]): WorkbookModel {
  return { fileName, date1904: false, sheets: [{ name: 'Sheet1', visibility: 'visible', cells }], names: [], externalLinks: [] };
}
const PLAIN = book('plain.xlsx', [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }]);
const VOLATILE = book('volatile.xlsx', [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'NOW()' }]);

class FakeImportWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  terminated = false;
  constructor(private readonly answer: (id: number) => unknown) {}
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const answer = this.answer((message as { id: number }).id);
    queueMicrotask(() => {
      if (!this.terminated) this.handlers?.message(answer);
    });
  }
  terminate(): void {
    this.terminated = true;
  }
}

interface Rig {
  createService: () => WorkbookService;
  created: WorkbookService[];
  disposed: WorkbookService[];
  engineWorkers: FakeWorker[];
  importWorkers: FakeImportWorker[];
  next: { model: WorkbookModel };
}

function rig(engineAction: (index: number) => FakeAction = () => 'host'): Rig {
  const created: WorkbookService[] = [];
  const disposed: WorkbookService[] = [];
  const engineWorkers: FakeWorker[] = [];
  const importWorkers: FakeImportWorker[] = [];
  const next = { model: PLAIN };
  const createService = (): WorkbookService => {
    const engine = new EngineClient({
      createWorker: (): WorkerLike => {
        const worker = new FakeWorker({ onRequest: (_message, index) => engineAction(index) });
        engineWorkers.push(worker);
        return worker;
      },
    });
    const importer = new ImportClient({
      createWorker: (): WorkerLike => {
        const model = next.model;
        const worker = new FakeImportWorker((id) => ({ id, type: 'imported', model, notices: [] }));
        importWorkers.push(worker);
        return worker;
      },
    });
    const service = new WorkbookService({
      engine,
      importer,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
    const dispose = service.dispose.bind(service);
    service.dispose = (): void => {
      disposed.push(service);
      dispose();
    };
    created.push(service);
    return service;
  };
  return { createService, created, disposed, engineWorkers, importWorkers, next };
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

function drop(name: string): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [new File(['x'], name)] } });
}

describe('App with fake workers', () => {
  it('a dropped valid file shows its summary and the empty Findings text', async () => {
    const r = rig();
    render(<App createService={r.createService} />);
    drop('plain.xlsx');
    const summary = await screen.findByRole('region', { name: 'Workbook summary' });
    expect(within(summary).getByRole('heading').textContent).toBe('plain.xlsx');
    expect(within(summary).getByRole('listitem').textContent).toBe('Sheet1: 1 formula cell');
    expect(screen.getByTestId('no-findings').textContent).toBe(NO_FINDINGS);
    expect(screen.queryByTestId('message-banner')).toBeNull();
  });

  it('a dropped file with a Finding shows its row under the cannot test group', async () => {
    const r = rig();
    r.next.model = VOLATILE;
    render(<App createService={r.createService} />);
    drop('volatile.xlsx');
    const group = await screen.findByTestId('findings-group-cannotTest');
    expect(within(group).getByRole('heading').textContent).toBe('cannot test');
    const rows = within(group).getAllByTestId('finding-row');
    expect(rows).toHaveLength(1);
    const row = rows[0] as HTMLElement;
    expect(row.querySelector('[data-field="sheet"]')?.textContent).toBe('Sheet1');
    expect(row.querySelector('[data-field="address"]')?.textContent).toBe('B1');
    expect(row.querySelector('[data-field="formula"]')?.textContent).toBe('NOW()');
    expect(screen.queryByTestId('no-findings')).toBeNull();
  });

  it('a bad file keeps the previous workbook and shows its message', async () => {
    const r = rig();
    render(<App createService={r.createService} />);
    drop('plain.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    drop('notes.txt');
    const expected = checkExtension('notes.txt');
    if (expected === null) throw new Error('notes.txt must be rejected');
    // Task 7.1, Requirement 4.1, 4.2, 4.5 and 4.6: the rejection is a File_Problem (role alert) with spec 1's
    // text unchanged and then the fixed Suggested_Fix, not the old message banner. The kept workbook and
    // its Findings below are asserted as before.
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toBe(`${describeImportRejection(expected)} Save the sheet as an .xlsx file and open that file.`);
    expect(screen.getByRole('heading', { name: 'plain.xlsx' })).toBeTruthy();
    expect(screen.getByTestId('no-findings').textContent).toBe(NO_FINDINGS);
  });

  it('an engine failure empties the screen and shows the failure message', async () => {
    // The first request (the first load) is answered; the second (the second load) hits an error event.
    const r = rig((index) => (index === 0 ? 'host' : 'error'));
    render(<App createService={r.createService} />);
    drop('plain.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    drop('plain.xlsx');
    // Task 7.1, Requirement 4.5 and 4.6: the Engine_Failure is a File_Problem (role alert) on the Landing with
    // spec 1's text unchanged and then its fixed Suggested_Fix, not the old message banner. The text is read
    // from the problem's own paragraph, which is the same on the bridge during the open and on the Landing.
    const banner = await screen.findByRole('alert');
    expect(banner.querySelector('.file-problem-text')?.textContent).toBe(`${WORKER_ERROR_TEXT} Choose the file again.`);
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
    expect(screen.queryByTestId('no-findings')).toBeNull();
    expect(screen.queryAllByTestId('finding-row')).toHaveLength(0);
    expect(errorSpy.mock.calls.map((call) => call[0] as unknown)).toEqual([{ category: 'engine', code: 'worker_error' }]);
  });

  it('disables the drop zone and the samples while a load is in flight', async () => {
    const r = rig();
    render(<App createService={r.createService} />);
    const input = (): HTMLInputElement => {
      const found = screen.getByTestId('drop-zone').querySelector('input');
      if (found === null) throw new Error('no file input');
      return found;
    };
    const buttons = (hidden: boolean): HTMLButtonElement[] =>
      SAMPLE_WORKBOOKS.filter((sample) => hidden === false || sample.id !== HERO_SAMPLE_ID).map(
        (sample) => screen.getByRole('button', { name: sample.label, hidden }) as HTMLButtonElement,
      );
    drop('plain.xlsx');
    await waitFor(() => {
      expect(input().disabled).toBe(true);
      // While the Landing is shown the list sits in the collapsed disclosure and leaves out the Hero_Sample.
      expect(buttons(true).map((button) => button.disabled)).toEqual(buttons(true).map(() => true));
    });
    await screen.findByRole('region', { name: 'Workbook summary' });
    expect(input().disabled).toBe(false);
    expect(buttons(false).map((button) => button.disabled)).toEqual(SAMPLE_WORKBOOKS.map(() => false));
  });

  it('opens a sample through the same service', async () => {
    const r = rig();
    render(<App createService={r.createService} />);
    const spy: OpenSource[] = [];
    const service = r.created[0];
    if (service === undefined) throw new Error('no service');
    const open = service.open.bind(service);
    service.open = (source): Promise<void> => {
      spy.push(source);
      return open(source);
    };
    fireEvent.click(screen.getByRole('button', { name: 'Other sample sheets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Findings tour' }));
    await screen.findByRole('region', { name: 'Workbook summary' });
    expect(spy).toEqual([{ kind: 'sample', id: 'findings-tour' }]);
  });
});

describe('StrictMode double mount', () => {
  it('leaves one live service and no worker, and the live service opens a file', async () => {
    const r = rig();
    render(
      <StrictMode>
        <App createService={r.createService} />
      </StrictMode>,
    );
    expect(r.created).toHaveLength(2);
    expect(r.disposed).toEqual([r.created[0]]);
    expect(r.engineWorkers).toHaveLength(0);
    expect(r.importWorkers).toHaveLength(0);
    drop('plain.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    expect(r.engineWorkers).toHaveLength(1);
    expect(r.importWorkers).toHaveLength(1);
    expect(r.importWorkers[0]?.terminated).toBe(true);
  });

  it('disposes the live service on unmount', () => {
    const r = rig();
    const view = render(
      <StrictMode>
        <App createService={r.createService} />
      </StrictMode>,
    );
    view.unmount();
    expect(r.disposed).toEqual(r.created);
  });
});
