// @vitest-environment jsdom
// Task 7.1 (File_Problems on the Landing, Requirement 4) and task 7.3 (the Run_Sample_Button and the
// Guided_Run, Requirement 5) in the real App. Limits: jsdom, fake workers and a fake byte reader; no
// real sample file is fetched and no layout is measured.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import type { BytesOutcome, BytesSource } from '../client/boundedBytes';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import { MACROS_MESSAGE, macrosFinding } from '../model/findings';
import type { Finding } from '../model/findings';
import { describeEngineFailure, describeImportRejection } from '../model/rejections';
import type { WorkbookModel } from '../model/workbook';
import { HERO_SAMPLE_ID } from '../samples/manifest';
import { FakeWorker } from '../testing/fakeWorker';
import type { FakeAction } from '../testing/fakeWorker';
import { heroModel } from '../testing/guidedRunRig';
import { App } from './App';
import { NO_FORMULAS_FIX, NO_FORMULAS_TEXT } from './guided/problems';

afterEach(cleanup);

const WITH_FORMULA: WorkbookModel = {
  fileName: 'b.xlsx',
  date1904: false,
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
  names: [],
  externalLinks: [],
};
const NO_FORMULA: WorkbookModel = {
  ...WITH_FORMULA,
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } }] }],
};

class ImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  constructor(
    private readonly model: WorkbookModel,
    private readonly notices: Finding[],
  ) {}
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: this.model, notices: this.notices }));
  }
  terminate(): void {}
}

interface Rig {
  createService: () => WorkbookService;
  sources: BytesSource[];
  runRequests: () => number;
  /** Holds the next byte read until `release`. */
  hold(): void;
  release(): void;
  /** Makes the next byte read fail like a failed sample fetch. */
  failNextRead(): void;
}

function rig(model: WorkbookModel, options: { notices?: Finding[]; engine?: (index: number) => FakeAction } = {}): Rig {
  const sources: BytesSource[] = [];
  const engineWorkers: FakeWorker[] = [];
  let runs = 0;
  let holding = false;
  let failing = false;
  let gate: (() => void) | null = null;
  const createService = (): WorkbookService =>
    new WorkbookService({
      engine: new EngineClient({
        createWorker: (): WorkerLike => {
          const worker = new FakeWorker({
            onRequest: (message, index) => {
              if ((message as { type?: string }).type === 'run') runs += 1;
              return options.engine === undefined ? 'host' : options.engine(index);
            },
          });
          engineWorkers.push(worker);
          return worker;
        },
      }),
      importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker(model, options.notices ?? []) }),
      ownsEngine: true,
      readBytes: async (source): Promise<BytesOutcome> => {
        sources.push(source);
        if (holding) {
          holding = false;
          await new Promise<void>((resolve) => {
            gate = resolve;
          });
        }
        if (failing) {
          failing = false;
          return { status: 'failed', rejection: { code: 'fetch_failed', step: 'fetching the sample' } };
        }
        return { status: 'bytes', bytes: new ArrayBuffer(8) };
      },
    });
  return {
    createService,
    sources,
    runRequests: () => runs,
    hold: (): void => {
      holding = true;
    },
    release: (): void => {
      const open = gate;
      gate = null;
      if (open !== null) open();
    },
    failNextRead: (): void => {
      failing = true;
    },
  };
}

function drop(name: string, size = 8): void {
  const file = { name, size, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [file] } });
}

function heatButtonsInPage(): number {
  return screen.getByRole('main').querySelectorAll('[data-heat]').length;
}

// The problem's own paragraph, without the button label.
function problemText(alert: HTMLElement): string | null | undefined {
  return alert.querySelector('.file-problem-text')?.textContent;
}

describe('File_Problems on the Landing (task 7.1, Requirement 4)', () => {
  it('too_large: the alert holds spec 1 text and the fixed fix, with one Heat_Button on the Screen', async () => {
    render(<App createService={rig(WITH_FORMULA).createService} />);
    drop('big.xlsx', 10485761);
    const alert = await screen.findByRole('alert');
    const text = describeImportRejection({ code: 'too_large', bytes: 10485761, limitBytes: 10485760 });
    expect(problemText(alert)).toBe(`${text} Save a smaller copy, or remove sheets you do not need, and open it again.`);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Your spreadsheet');
    expect(heatButtonsInPage()).toBe(1);
    expect(within(alert).getByRole('button', { name: 'Choose another file' })).toBeTruthy();
  });

  it('bad_extension: the Wrong_Type fix', async () => {
    render(<App createService={rig(WITH_FORMULA).createService} />);
    drop('notes.txt');
    const alert = await screen.findByRole('alert');
    expect(problemText(alert)).toBe(
      `${describeImportRejection({ code: 'bad_extension', received: '.txt', accepted: ['.xlsx', '.xlsm'] })} Save the sheet as an .xlsx file and open that file.`,
    );
  });

  it('no formulas: the fixed No_Formulas sentence, and Step 2 is unavailable', async () => {
    render(<App createService={rig(NO_FORMULA).createService} />);
    drop('b.xlsx');
    const alert = await screen.findByRole('alert');
    expect(problemText(alert)).toBe(`${NO_FORMULAS_TEXT} ${NO_FORMULAS_FIX}`);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Your spreadsheet');
    expect(screen.queryByRole('button', { name: /^2 Say what should hold/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
  });

  it('an Engine_Failure shows the Landing with spec 1 text and no workbook', async () => {
    render(<App createService={rig(WITH_FORMULA, { engine: () => 'error' }).createService} />);
    drop('b.xlsx');
    const alert = await screen.findByRole('alert');
    expect(problemText(alert)).toBe(`${describeEngineFailure({ kind: 'worker_error' })} Choose the file again.`);
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Your spreadsheet'));
  });

  it('the problem goes away when the next open starts', async () => {
    const r = rig(WITH_FORMULA);
    render(<App createService={r.createService} />);
    drop('notes.txt');
    await screen.findByRole('alert');
    r.hold();
    drop('b.xlsx');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    r.release();
    await screen.findByRole('region', { name: 'Workbook summary' });
  });

  it('"Choose another file" opens the picker and its file goes to the open path', async () => {
    const r = rig(WITH_FORMULA);
    const { container } = render(<App createService={r.createService} />);
    drop('notes.txt');
    await screen.findByRole('alert');
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    const picker = inputs[inputs.length - 1];
    if (picker === undefined) throw new Error('no file input');
    fireEvent.change(picker, { target: { files: [new File(['x'], 'good.xlsx')] } });
    await screen.findByRole('region', { name: 'Workbook summary' });
    expect(r.sources.some((s) => s.kind === 'file' && s.file.name === 'good.xlsx')).toBe(true);
  });

  it('a workbook with macros loads, shows the Macros_Warning and no alert', async () => {
    render(<App createService={rig(WITH_FORMULA, { notices: [macrosFinding()] }).createService} />);
    drop('b.xlsm');
    await screen.findByRole('region', { name: 'Workbook summary' });
    expect(screen.getByText(`${MACROS_MESSAGE} Results cover the formulas only.`)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(document.title).toBe('Coldspot: Say what should hold'));
  });
});

describe('The Run_Sample_Button and the Guided_Run in the App (task 7.3, Requirement 5)', () => {
  it('shows the button on the Landing and not on the Say_Screen bridge', async () => {
    render(<App createService={rig(WITH_FORMULA).createService} />);
    expect(screen.getByRole('button', { name: 'Run the sample' })).toBeTruthy();
    drop('b.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    expect(screen.queryByRole('button', { name: 'Run the sample' })).toBeNull();
  });

  it('asks for the Hero_Sample only, disables the button while it opens, and starts one Check', async () => {
    const r = rig(heroModel());
    render(<App createService={r.createService} />);
    r.hold();
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Run the sample' }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByText('Opening the sample')).toBeTruthy();
    r.release();
    await screen.findByRole('region', { name: 'Workbook summary' });
    await waitFor(() => expect(r.runRequests()).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByText('Not checked yet')).toBeNull());
    expect(r.sources).toEqual([{ kind: 'sample', id: HERO_SAMPLE_ID }]);
  });

  it('a failed fetch shows the File_Problem and starts no Check', async () => {
    const r = rig(heroModel());
    render(<App createService={r.createService} />);
    r.failNextRead();
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample' }));
    const alert = await screen.findByRole('alert');
    expect(problemText(alert)).toBe(
      `${describeImportRejection({ code: 'fetch_failed', step: 'fetching the sample' })} Check your connection and choose the sample again.`,
    );
    expect(r.runRequests()).toBe(0);
    expect((screen.getByRole('button', { name: 'Run the sample' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a rejected file after a Guided_Run keeps the workbook, its Rules and their results', async () => {
    const r = rig(heroModel());
    render(<App createService={r.createService} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample' }));
    await screen.findByRole('region', { name: 'Workbook summary' });
    // "Not checked yet" clears when the first rule finishes, while the status line ("N of M rules.
    // Checking: ...") is still shown. The line goes away when the whole Check ends, so wait for that.
    await waitFor(() => {
      const panel = within(screen.getByRole('region', { name: 'Rules' }));
      expect(panel.queryByRole('status')).toBeNull();
      expect(panel.queryByText('Not checked yet')).toBeNull();
      expect(panel.getByRole('button', { name: 'Check rules' })).toBeTruthy();
    });
    expect(screen.queryByText('Not checked yet')).toBeNull();
    const before = screen.getByRole('region', { name: 'Rules' }).textContent;
    drop('notes.txt');
    await screen.findByRole('alert');
    expect(screen.getByRole('region', { name: 'Workbook summary' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Rules' }).textContent).toBe(before);
  });
});
