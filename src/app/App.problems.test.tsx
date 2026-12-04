// @vitest-environment jsdom
// Task 7.1 (File_Problems on the Landing, Requirement 4) and task 7.3 (the Run_Sample_Button and the
// Guided_Run, Requirement 5) in the real App. Limits: jsdom, fake workers and a fake byte reader; no
// real sample file is fetched and no layout is measured.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { findSayScreen } from '../testing/guidedFlow';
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

// Counts in the whole app, header included (Requirement 16.3 covers the Top_Band's button too).
function heatButtonsInPage(): number {
  return document.querySelectorAll('[data-heat]').length;
}

// The file input that "Choose another file" clicks: the click is spied on and the target recorded.
function pickerClickedBy(buttonName: string): HTMLInputElement {
  const spy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
  let clicked: unknown;
  try {
    fireEvent.click(screen.getByRole('button', { name: buttonName }));
    expect(spy).toHaveBeenCalledTimes(1);
    clicked = spy.mock.contexts[0];
  } finally {
    spy.mockRestore();
  }
  if (!(clicked instanceof HTMLInputElement)) throw new Error('the button clicked no file input');
  return clicked;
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
    await findSayScreen();
  });

  it('"Choose another file" opens the picker and its file goes to the open path', async () => {
    const r = rig(WITH_FORMULA);
    render(<App createService={r.createService} />);
    drop('notes.txt');
    await screen.findByRole('alert');
    const picker = pickerClickedBy('Choose another file');
    expect(picker.hidden).toBe(true);
    expect(screen.getByTestId('drop-zone').contains(picker)).toBe(false);
    fireEvent.change(picker, { target: { files: [new File(['x'], 'good.xlsx')] } });
    await findSayScreen();
    expect(r.sources.some((s) => s.kind === 'file' && s.file.name === 'good.xlsx')).toBe(true);
  });

  it('a workbook with no formulas and with macros keeps the Macros_Warning and the Findings visible', async () => {
    render(<App createService={rig(NO_FORMULA, { notices: [macrosFinding()] }).createService} />);
    drop('b.xlsm');
    const alert = await screen.findByRole('alert');
    expect(problemText(alert)).toBe(`${NO_FORMULAS_TEXT} ${NO_FORMULAS_FIX}`);
    // Requirements 4.3 and 4.4, spec 1 criterion 14.1: the notices stay visible under the problem.
    expect(screen.getByText(`${MACROS_MESSAGE} Results cover the formulas only.`)).toBeTruthy();
    const findings = screen.getByRole('region', { name: 'Findings' });
    expect(within(findings).getByTestId('findings-group-outOfScope').textContent).toContain(MACROS_MESSAGE);
    expect(screen.queryByRole('button', { name: /^2 Say what should hold/ })).toBeNull();
  });

  it('a no-formula workbook without notices still shows no Macros_Warning', async () => {
    render(<App createService={rig(NO_FORMULA).createService} />);
    drop('b.xlsx');
    await screen.findByRole('alert');
    expect(screen.queryByText(/Results cover the formulas only/)).toBeNull();
  });

  it.each([
    ['a rejection', 'notes.txt', WITH_FORMULA],
    ['no formulas', 'b.xlsx', NO_FORMULA],
  ])('%s: the one Heat_Button of the whole app is the problem\'s "Choose another file"', async (_name, file, model) => {
    render(<App createService={rig(model).createService} />);
    drop(file);
    const alert = await screen.findByRole('alert');
    expect(heatButtonsInPage()).toBe(1);
    expect(within(alert).getByRole('button', { name: 'Choose another file' }).getAttribute('data-heat')).toBe('true');
    const sample = screen.getByRole('button', { name: 'Run the sample' });
    expect(sample.hasAttribute('data-heat')).toBe(false);
  });

  it('the Run_Sample_Button is the one Heat_Button again on the clean Landing', () => {
    render(<App createService={rig(WITH_FORMULA).createService} />);
    expect(heatButtonsInPage()).toBe(1);
    expect(screen.getByRole('button', { name: 'Run the sample' }).getAttribute('data-heat')).toBe('true');
  });

  it('a workbook with macros loads, shows the Macros_Warning and no alert', async () => {
    render(<App createService={rig(WITH_FORMULA, { notices: [macrosFinding()] }).createService} />);
    drop('b.xlsm');
    await findSayScreen();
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
    await findSayScreen();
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
    // Edited for J1 (spec cold-read-design, Requirement 33): the sample run first shows Step 2 with the
    // filled rule and the `.filled` line for about 2.2 s, then the Checking_Screen for at least about
    // 2.4 s, then the Overview. The waits are longer for that reason; what they wait for is unchanged.
    await waitFor(() => expect(document.title).toBe('Coldspot: Say what should hold'));
    expect(document.querySelector('.filled')?.textContent).toBe('Coldspot filled this rule for the sample. Checking it next.');
    await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Checking|Overview|All clear)$/), { timeout: 4000 });
    await waitFor(() => expect(r.runRequests()).toBeGreaterThan(0));
    await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByText('Not checked yet')).toBeNull());
    expect(r.sources).toEqual([{ kind: 'sample', id: HERO_SAMPLE_ID }]);
  });

  it('a press on "Check rules" during the sample hold is ignored: the button is disabled and exactly one Check runs (26.3)', async () => {
    const sampleRun = async (press: boolean): Promise<number> => {
      const r = rig(heroModel());
      render(<App createService={r.createService} />);
      fireEvent.click(screen.getByRole('button', { name: 'Run the sample' }));
      await waitFor(() => expect(document.title).toBe('Coldspot: Say what should hold'));
      if (press) {
        const check = await screen.findByRole('button', { name: 'Check rules' });
        expect((check as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(check);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
        });
        // Still on Step 2 and no run sent: the press started nothing.
        expect(document.title).toBe('Coldspot: Say what should hold');
        expect(r.runRequests()).toBe(0);
      }
      await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/), { timeout: 9000 });
      await waitFor(() => expect(screen.queryByText('Not checked yet')).toBeNull());
      const total = r.runRequests();
      cleanup();
      return total;
    };
    const once = await sampleRun(false);
    expect(once).toBeGreaterThan(0);
    expect(await sampleRun(true)).toBe(once);
  }, 40000);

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
    // Task 13.10 (Requirement 10.1): the Guided_Run ends on the Overview, which has no "Workbook
    // summary" region, no old Rules region and no Drop_Zone. The case keeps what it protects: a
    // rejected file leaves the workbook, its Rules and their results in place.
    // Task 6.4 rule: the Drop_Zone is on Step 1 only, so the drop goes through Step 1. The old check
    // was whole-text equality of the Rules region across the rejection. It is restored on the same
    // Step: the Overview's rules list is captured at Step 3 before the drop and, after the rejection,
    // Step 3 is chosen again and the list must be identical, character for character.
    // Edited for J1: the sample run reaches the Overview after Step 2 and Checking, about 4.6 s, so this
    // wait is longer. What it waits for is unchanged.
    await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/), { timeout: 9000 });
    await waitFor(() => expect(screen.queryByText('Not checked yet')).toBeNull());
    // Fix round 1 (PR #98): the exact-text query above misses a chip whose node holds more text, so under
    // a loaded full-suite run the list could be captured while one rule was still unchecked. Wait on the
    // list text as well; every assertion below is unchanged.
    await waitFor(() => {
      const text = document.querySelector('.cover')?.textContent ?? '';
      expect(text).not.toBe('');
      expect(text).not.toContain('is not checked yet');
    });
    const chips = [...document.querySelectorAll('.cover .rt')].map((e) => (e.textContent ?? '').split(',')[0]);
    expect(chips.length).toBeGreaterThan(0);
    const before = document.querySelector('.cover')?.textContent ?? '';
    expect(before).not.toBe('');
    // The App says `checkEnded` from a passive effect that runs after the commit that shows the
    // results. The Overview and its results can be in the DOM before that effect has run, and an
    // effect that runs after the click would move the page back to the Overview. Flush the pending
    // effects so the click below is the last navigation.
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: /1 Open a sheet/ }));
    drop('notes.txt');
    await screen.findByRole('alert');
    await waitFor(() => expect(document.title).toBe('Coldspot: File problem'));
    await act(async () => {
      await Promise.resolve();
    });
    // Task 17.1 (rule of task 6.4): the bridge's "Workbook summary" and Rules regions are gone. The kept
    // workbook, Rules and results are read from the Overview below, which must be identical.
    fireEvent.click(screen.getByRole('button', { name: /3 See what breaks/ }));
    await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/));
    expect(document.querySelector('.cover')?.textContent).toBe(before);
    expect(screen.queryByText('Not checked yet')).toBeNull();
  });
});
