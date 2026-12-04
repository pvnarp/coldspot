// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';

// Task 12.1 (Requirements 8.1, 8.3, 8.5, 8.6, 8.7, 6.13, 16.3, 16.9, 1.6; design, "Overview first
// after every run", "Check failures and dropped checks"). Limit: jsdom with fake workers. The engine
// answers to scenario runs are held by hand so that a Check stays running while the test looks.
// Until group 13 the screen after a Check is the LegacyBody bridge, so these tests read the
// document title (the Screen `screenFor` names), not Overview content.

afterEach(cleanup);

const SLOW = { timeout: 5000 };
const AFTER_CHECK = /^Coldspot: (Overview|All clear)$/;

let errorSpy: MockInstance;
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  errorSpy.mockRestore();
});

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function book(fileName: string, cells: CellModel[]): WorkbookModel {
  return { fileName, date1904: false, sheets: [{ name: 'Sheet1', visibility: 'visible', cells }], names: [], externalLinks: [] };
}
const WITH_FORMULA = book('plain.xlsx', [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }]);
const OTHER = book('other.xlsx', [num('A1', 5), { address: 'B1', kind: 'formula', formula: 'A1*2' }]);

class FakeImportWorker implements WorkerLike {
  terminated = false;
  handlers: WorkerHandlers | undefined;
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
  next: { model: WorkbookModel };
  hold: { on: boolean };
  /** Lets the scenario answers held so far go, and holds the later ones. */
  releaseHeld(): void;
  /** Lets every held scenario answer go, and every later one through at once. */
  finish(): void;
}

function rig(): Rig {
  const workers: FakeWorker[] = [];
  const next = { model: WITH_FORMULA };
  const hold = { on: true };
  const createService = (): WorkbookService => {
    const engine = new EngineClient({
      createWorker: (): WorkerLike => {
        const worker = new FakeWorker({
          onRequest: (message) => (hold.on && (message as { type?: string }).type === 'run' ? 'hold' : 'host'),
        });
        workers.push(worker);
        return worker;
      },
    });
    const importer = new ImportClient({
      createWorker: (): WorkerLike =>
        new FakeImportWorker((id) => ({ id, type: 'imported', model: next.model, notices: [] })),
    });
    return new WorkbookService({
      engine,
      importer,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
  };
  const releaseHeld = (): void => {
    for (const worker of workers) worker.release();
  };
  const finish = (): void => {
    hold.on = false;
    for (const worker of workers) worker.release();
  };
  return { createService, next, hold, releaseHeld, finish };
}

function drop(name: string): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], name)] } });
}

function addDirectionRule(): void {
  const card = within(screen.getByRole('group', { name: 'Never goes down' }));
  fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'B1' } });
  fireEvent.change(card.getByRole('textbox', { name: 'Input cell' }), { target: { value: 'A1' } });
  const [from, to, step] = card.getAllByRole('spinbutton');
  fireEvent.change(from as HTMLElement, { target: { value: '0' } });
  fireEvent.change(to as HTMLElement, { target: { value: '3' } });
  fireEvent.change(step as HTMLElement, { target: { value: '1' } });
  fireEvent.click(card.getByRole('button', { name: /^Add (another )?rule$/ }));
}

async function startHeldCheck(r: Rig, wrap = false, ruleCount = 1): Promise<void> {
  render(wrap ? <StrictMode><App createService={r.createService} /></StrictMode> : <App createService={r.createService} />);
  drop('plain.xlsx');
  await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
  for (let i = 0; i < ruleCount; i += 1) addDirectionRule();
  fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
  await waitFor(() => {
    expect(document.title).toBe('Coldspot: Checking');
  }, SLOW);
}

describe('The Checking_Screen in the App (Requirements 6.13, 8.1, 8.3, 8.5, 16.3, 16.9)', () => {
  it('"Check rules" shows the Checking_Screen with its texts, one progress element, no button and no data-heat in the document', async () => {
    const r = rig();
    await startHeldCheck(r);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Checking your rules');
    expect(screen.getByText('0 of 1 rules')).toBeTruthy();
    expect(document.querySelector('.checking-running')?.textContent).toMatch(/^Checking: ./);
    expect(screen.getByText('Coldspot tries up to 2,000 scenarios for each rule.')).toBeTruthy();
    expect(document.querySelectorAll('progress').length).toBe(1);
    const main = document.querySelector('main') as HTMLElement;
    expect(within(main).queryAllByRole('button').length).toBe(0);
    // Requirement 16.9 and 16.3: no Heat_Button on this Screen, counted across the whole document.
    expect(document.querySelectorAll('[data-heat]').length).toBe(0);
    // The bridge's old Rules panel and drop zone are gone from this Screen.
    expect(screen.queryByRole('region', { name: 'Rules' })).toBeNull();
    expect(screen.queryByTestId('drop-zone')).toBeNull();
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('3 See what breaks');
    r.finish();
    await waitFor(() => {
      expect(document.title).toMatch(AFTER_CHECK);
    }, SLOW);
  });

  it('shows no Rule_Result of an earlier Check while a Check runs (8.5)', async () => {
    const r = rig();
    r.hold.on = false;
    render(<App createService={r.createService} />);
    drop('plain.xlsx');
    await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
    addDirectionRule();
    fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
    await waitFor(() => {
      expect(document.title).toMatch(AFTER_CHECK);
    }, SLOW);
    fireEvent.click(screen.getByRole('button', { name: /2 Say what should hold/ }));
    expect(document.title).toBe('Coldspot: Say what should hold');
    r.hold.on = true;
    fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
    await waitFor(() => {
      expect(document.title).toBe('Coldspot: Checking');
    }, SLOW);
    const main = (document.querySelector('main') as HTMLElement).textContent ?? '';
    expect(main).not.toMatch(/Holds|Broken|Can't test|Needs a fix|scenarios tried/);
    r.finish();
    await waitFor(() => {
      expect(document.title).toMatch(AFTER_CHECK);
    }, SLOW);
  });
});

describe('Steps during a Check (Requirements 8.7, 1.6)', () => {
  it('Step 2 stays available, leaves the Check running, and Step 3 shows the Checking_Screen again', async () => {
    const r = rig();
    await startHeldCheck(r);
    fireEvent.click(screen.getByRole('button', { name: /2 Say what should hold/ }));
    expect(document.title).toBe('Coldspot: Say what should hold');
    // The Check was not stopped: Step 3 is still the Checking_Screen, with no new "Check rules" press.
    fireEvent.click(screen.getByRole('button', { name: /3 See what breaks/ }));
    expect(document.title).toBe('Coldspot: Checking');
    expect(screen.getByText('0 of 1 rules')).toBeTruthy();
    r.finish();
    await waitFor(() => {
      expect(document.title).toMatch(AFTER_CHECK);
    }, SLOW);
  });

  it('Step 1 stays available and leaves the Check running', async () => {
    const r = rig();
    await startHeldCheck(r);
    fireEvent.click(screen.getByRole('button', { name: /1 Open a sheet/ }));
    expect(document.title).toBe('Coldspot: Open a sheet');
    r.finish();
    // The Check ends while the user is on Step 1: the Overview-first effect brings the Overview (8.6).
    await waitFor(() => {
      expect(document.title).toMatch(AFTER_CHECK);
    }, SLOW);
  });
});

describe('The Overview-first effect (Requirement 8.6; design "Overview first after every run")', () => {
  it('moves to the Overview once for a Check, also under StrictMode: Step 2 afterwards stays on Step 2', async () => {
    const r = rig();
    await startHeldCheck(r, true);
    r.finish();
    await waitFor(() => {
      expect(document.title).toMatch(AFTER_CHECK);
    }, SLOW);
    fireEvent.click(screen.getByRole('button', { name: /2 Say what should hold/ }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.title).toBe('Coldspot: Say what should hold');
  });

  it('does not move to an Overview when the workbook is replaced during the Check', async () => {
    const r = rig();
    // Two rules, so the Check is still running when the first scenario answer is let go.
    await startHeldCheck(r, false, 2);
    r.next.model = OTHER;
    fireEvent.click(screen.getByRole('button', { name: /1 Open a sheet/ }));
    drop('other.xlsx');
    // The engine takes one request at a time, so the open waits behind the held scenario answer.
    r.releaseHeld();
    await waitFor(() => {
      expect(document.title).toBe('Coldspot: Say what should hold');
    }, SLOW);
    r.finish();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.title).toBe('Coldspot: Say what should hold');
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('2 Say what should hold');
  });
});
