// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';
import { NO_FORMULAS_TEXT } from './guided/problems';
import type { Rule } from '../rules/types';
import { runCheck } from '../rules/check/runCheck';

// Wraps the real runCheck so the test counts exactly how many Checks start, and with which rules.
vi.mock('../rules/check/runCheck', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../rules/check/runCheck')>();
  return { ...actual, runCheck: vi.fn(actual.runCheck) };
});

// Task 14.2 (Requirements 12.1, 12.8, 12.10 to 12.13, 7.11) in the real App: the Results_View and the
// recheck flow. Limit: jsdom with fake workers and a fake byte reader; no layout is measured, and the
// fake engine answers every scenario from the host, so rules hold or fail by the fake's rules only.

afterEach(cleanup);

const SLOW = { timeout: 5000 };
let errorSpy: MockInstance;
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  errorSpy.mockRestore();
});

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const model = (fileName: string, sheet: string, cells: CellModel[]): WorkbookModel => ({
  fileName,
  date1904: false,
  sheets: [{ name: sheet, visibility: 'visible', cells }],
  names: [],
  externalLinks: [],
});
const FIRST = model('first.xlsx', 'Sheet1', [num('A1', 1), fx('B1')]);
const SECOND = model('second.xlsx', 'Sheet1', [num('A1', 2), fx('B1'), fx('C1')]);
const RENAMED = model('renamed.xlsx', 'Other', [num('A1', 2), fx('B1')]);
const PLAIN = model('plain.xlsx', 'Sheet1', [num('A1', 2)]);

interface Rig {
  createService: () => WorkbookService;
  next(model: WorkbookModel): void;
  hold(): void;
  release(): void;
  runs(): number;
}

function rig(first: WorkbookModel): Rig {
  let current = first;
  let holding = false;
  let gate: (() => void) | null = null;
  let runs = 0;
  class ImportWorker implements WorkerLike {
    private handlers: WorkerHandlers | undefined;
    connect(handlers: WorkerHandlers): void {
      this.handlers = handlers;
    }
    postMessage(message: unknown): void {
      const id = (message as { id: number }).id;
      const picked = current;
      queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: picked, notices: [] }));
    }
    terminate(): void {}
  }
  return {
    createService: () =>
      new WorkbookService({
        engine: new EngineClient({
          createWorker: (): WorkerLike =>
            new FakeWorker({
              onRequest: (message) => {
                if ((message as { type?: string }).type === 'run') runs += 1;
                return 'host';
              },
            }),
        }),
        importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker() }),
        ownsEngine: true,
        readBytes: async () => {
          if (holding) {
            holding = false;
            await new Promise<void>((resolve) => {
              gate = resolve;
            });
          }
          return { status: 'bytes', bytes: new ArrayBuffer(8) };
        },
      }),
    next: (m) => {
      current = m;
    },
    hold: () => {
      holding = true;
    },
    release: () => {
      const open = gate;
      gate = null;
      if (open !== null) open();
    },
    runs: () => runs,
  };
}

function drop(name: string): void {
  const file = { name, size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [file] } });
}

const overviewOrClear = /^Coldspot: (Overview|All clear)$/;

// Opens FIRST, adds "Never goes down" on B1 for A1, checks, and opens the Results_View.
async function toResults(r: Rig): Promise<void> {
  render(<App createService={r.createService} />);
  drop('first.xlsx');
  const card = within(await screen.findByRole('group', { name: 'Never goes down' }, SLOW));
  fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'B1' } });
  fireEvent.change(card.getByRole('textbox', { name: 'Input cell' }), { target: { value: 'A1' } });
  const [from, to, step] = card.getAllByRole('spinbutton');
  fireEvent.change(from as HTMLElement, { target: { value: '0' } });
  fireEvent.change(to as HTMLElement, { target: { value: '3' } });
  fireEvent.change(step as HTMLElement, { target: { value: '1' } });
  fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
  await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
  fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
  await waitFor(() => expect(document.title).toBe('Coldspot: Findings'));
}

describe('The Results_View in the App (Requirement 12, criteria 1, 2, 9)', () => {
  it('shows the groups, the Recheck_Row and the collapsed Sheet notes in place of the old panels', async () => {
    await toResults(rig(FIRST));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Findings');
    expect(screen.getByRole('heading', { level: 2, name: 'Holds (1)' })).toBeTruthy();
    expect(screen.getByText(/^Holds\. Coldspot tried [\d,]+ scenarios? and found no break/)).toBeTruthy();
    expect(document.querySelector('.recheck-row .recheck-text')?.textContent).toBe('Fixed it? Drop the new file here to check again with the same rules.'); // G9
    expect(screen.getByRole('button', { name: 'Sheet notes' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Rules' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
  });
});

describe('The recheck flow (Requirement 12, criteria 8 and 10 to 13)', () => {
  it('carries the rule to the new workbook, starts one Check and ends on the Overview', async () => {
    const r = rig(FIRST);
    await toResults(r);
    const runsBefore = r.runs();
    r.next(SECOND);
    drop('second.xlsx');
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    expect(document.querySelector('.cover li .rc')?.textContent).toBe('Watches B1. Moves A1.');
    expect(document.querySelectorAll('.cover li')).toHaveLength(1);
    // The new workbook has its two formula cells in the coverage line.
    expect(document.querySelector('.covstat')?.textContent).toBe('Rules watch 1 of the 2 formula cells on Sheet1. Point at a rule to see its cells.');
    expect(r.runs()).toBeGreaterThan(runsBefore);
    const afterOne = r.runs();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(r.runs()).toBe(afterOne);
  });

  it('carries a Guided_Run rule and an added rule in order and starts exactly one Check for the recheck', async () => {
    const DEALS = model('deals.xlsx', 'Deals', [num('A1', 1), num('B13', 1), fx('D1')]);
    const withStatement: WorkbookModel = {
      ...DEALS,
      sheets: [...DEALS.sheets, { name: 'Statement', visibility: 'visible', cells: [fx('C8')] }],
    };
    const r = rig(withStatement);
    const spy = vi.mocked(runCheck);
    render(<App createService={r.createService} />);
    fireEvent.click(screen.getByRole('button', { name: 'Other sample sheets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Planted mistake: more sales, less pay' }));
    const card = within(await screen.findByRole('group', { name: 'Never goes down' }, SLOW));
    fireEvent.change(card.getByLabelText('Input cell'), { target: { value: 'A1' } });
    fireEvent.change(card.getByLabelText('Try values for A1 smallest'), { target: { value: '0' } });
    fireEvent.change(card.getByLabelText('Try values for A1 largest'), { target: { value: '3' } });
    fireEvent.change(card.getByLabelText('Try values for A1 step'), { target: { value: '1' } });
    fireEvent.change(card.getByLabelText('Watched cell'), { target: { value: 'D1' } });
    fireEvent.click(card.getByRole('button', { name: 'Add another rule' }));
    spy.mockClear();
    fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    expect(spy).toHaveBeenCalledTimes(1);
    const first = (spy.mock.calls[0]?.[1] ?? []) as readonly Rule[];
    expect(first).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    await waitFor(() => expect(document.title).toBe('Coldspot: Findings'));
    spy.mockClear();
    // A new object: the workbook key is the model's identity, as for a file read again.
    r.next({ ...withStatement, fileName: 'deals2.xlsx' });
    drop('deals2.xlsx');
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(spy).toHaveBeenCalledTimes(1);
    const carried = (spy.mock.calls[0]?.[1] ?? []) as readonly Rule[];
    expect(carried.map((c) => c.spec)).toEqual(first.map((c) => c.spec));
    expect(JSON.stringify(carried[0]?.spec)).toContain('B13');
    expect(JSON.stringify(carried[1]?.spec)).toContain('D1');
    // Bundled rule first, then the added one, by the cells each cover row names in the Overview.
    const sentences = Array.from(document.querySelectorAll('.cover li .rc')).map((n) => n.textContent ?? '');
    expect(sentences).toEqual([
      'Watches C8. Moves Deals!B13.',
      'Watches Deals!D1. Moves Deals!A1.',
    ]);
  });

  it('disables the row and shows "Reading your sheet" while the recheck loads', async () => {
    const r = rig(FIRST);
    await toResults(r);
    r.next(SECOND);
    r.hold();
    drop('second.xlsx');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Reading your sheet'));
    expect(document.title).toBe('Coldspot: Findings');
    expect((screen.getByRole('button', { name: 'Choose a file' }) as HTMLButtonElement).disabled).toBe(true);
    r.release();
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
  });

  it('keeps the old workbook, rule and results when the file is rejected, with the problem beside the row', async () => {
    const r = rig(FIRST);
    await toResults(r);
    const before = document.querySelector('.results-group')?.textContent;
    drop('notes.txt');
    const alert = await screen.findByRole('alert');
    expect(document.querySelector('.recheck-row')?.contains(alert)).toBe(true);
    expect(document.title).toBe('Coldspot: Findings');
    expect(document.querySelector('.results-group')?.textContent).toBe(before);
    expect(screen.getByRole('heading', { level: 2, name: 'Holds (1)' })).toBeTruthy();
    expect(screen.queryByText('Not checked yet')).toBeNull();
  });

  it('shows the No_Formulas problem and discards the carried rules for a file with no formulas', async () => {
    const r = rig(FIRST);
    await toResults(r);
    r.next(PLAIN);
    drop('plain.xlsx');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(NO_FORMULAS_TEXT), SLOW);
    expect(document.title).toBe('Coldspot: File problem');
    // A formula file opened next starts with no Rule: nothing was carried.
    r.next(SECOND);
    drop('second.xlsx');
    await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByText('Not checked yet')).toBeNull();
  });

  it('lands a carried rule that no longer binds in "Needs a fix", and "Fix this rule" changes it', async () => {
    const r = rig(FIRST);
    await toResults(r);
    r.next(RENAMED);
    drop('renamed.xlsx');
    await waitFor(() => expect(document.title).toMatch(overviewOrClear), SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    await waitFor(() => expect(document.title).toBe('Coldspot: Findings'));
    expect(screen.getByRole('heading', { level: 2, name: 'Needs a fix (1)' })).toBeTruthy();
    expect(screen.getAllByText(/This workbook has no sheet named Sheet1\./).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Fix this rule' }));
    expect(document.title).toBe('Coldspot: Say what should hold');
    const card = within(screen.getByRole('group', { name: 'Never goes down' }));
    fireEvent.click(card.getByRole('button', { name: /^(Add|Change|Save)/ }));
    // Change replaces the rule: one rule is still listed, not two.
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1));
  });
});
