// @vitest-environment jsdom
// Task 6.4: App mounts the guided frame. These cases cover the behaviour of the old page
// arrangement checks that task 6.4 changed in App.test.tsx, RulesPanel.test.tsx and
// app.round1.test.tsx (the page now opens on the Landing).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';
import { FOOTER_CREDIT_TEXT } from './screens/FooterCredit';

afterEach(cleanup);

function book(cells: WorkbookModel['sheets'][number]['cells']): WorkbookModel {
  return { fileName: 'b.xlsx', date1904: false, sheets: [{ name: 'Sheet1', visibility: 'visible', cells }], names: [], externalLinks: [] };
}
const WITH_FORMULA = book([
  { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
  { address: 'B1', kind: 'formula', formula: 'A1+1' },
]);
const NO_FORMULA = book([{ address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } }]);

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

function serviceFor(model: WorkbookModel): () => WorkbookService {
  return () =>
    new WorkbookService({
      engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker() }),
      importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker(model) }),
      ownsEngine: true,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
}

function drop(name: string): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], name)] } });
}

describe('App on the guided frame', () => {
  it('starts on the Landing with no workbook and no rule', () => {
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Your spreadsheet can look right and still pay the wrong amount.',
    );
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
    expect(screen.queryByText('There are no rules to check.')).toBeNull();
    expect(document.title).toBe('Coldspot: Open a sheet');
  });

  it('shows the Top_Band, the Step_Track and the Footer_Credit on the Landing', () => {
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    expect(screen.getByText('Coldspot')).toBeTruthy();
    expect(screen.getByText('1 Open a sheet').closest('[aria-current="step"]')).not.toBeNull();
    expect(screen.getByText('2 Say what should hold')).toBeTruthy();
    expect(screen.getByText(FOOTER_CREDIT_TEXT)).toBeTruthy();
  });

  it('shows the Top_Band, the Step_Track and the Footer_Credit after a file loads', async () => {
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    drop('b.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    expect(screen.getByText('Coldspot', { selector: '.top-band-name' })).toBeTruthy();
    expect(screen.getByText(FOOTER_CREDIT_TEXT)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^2 Say what should hold/ })).toBeTruthy();
  });

  it('shows the loading state on the Landing while a file opens', async () => {
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    drop('b.xlsx');
    expect((await screen.findAllByRole('status')).length).toBeGreaterThan(0);
    await screen.findByRole('region', { name: 'Workbook summary' });
  });

  it('a drop outside the Drop_Zone is prevented and changes nothing', () => {
    const { container } = render(<App createService={serviceFor(WITH_FORMULA)} />);
    const page = container.querySelector('.app-page');
    if (page === null) throw new Error('no page');
    const notCancelled = fireEvent.drop(page, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'b.xlsx')] } });
    expect(notCancelled).toBe(false);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Your spreadsheet');
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
  });

  it('a file that loads with a formula moves to Step 2', async () => {
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    drop('b.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    await waitFor(() => expect(document.title).toBe('Coldspot: Say what should hold'));
    // Task 9.4 (Requirement 6.1, 6.2): the Say_Screen shows its heading and five cards, so "Add rule"
    // is no longer one button: the first three cards show theirs, and the other two sit in the collapsed panel.
    expect(screen.getByRole('heading', { name: 'Say what should hold' })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add rule" })).toHaveLength(3);
  });

  it('a sample chosen from the list moves to Step 2', async () => {
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Other sample sheets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Findings tour' }));
    await screen.findByRole('region', { name: 'Workbook summary' });
    await waitFor(() => expect(document.title).toBe('Coldspot: Say what should hold'));
  });

  it('a file with no formula goes back to Step 1', async () => {
    render(<App createService={serviceFor(NO_FORMULA)} />);
    drop('b.xlsx');
    // Task 7.1, Requirement 4.4 and 4.6: the No_Formulas File_Problem shows on the Landing, which has no
    // workbook summary, so the wait is for the alert. The title assertion is unchanged.
    await screen.findByRole('alert');
    await waitFor(() => expect(document.title).toBe('Coldspot: File problem'));
  });

  it('a rejected file goes to Step 1 and shows the rejection', async () => {
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    drop('notes.txt');
    // Task 7.1, Requirement 4.6: the rejection shows as a File_Problem (role alert), not the old banner.
    await screen.findByRole('alert');
    await waitFor(() => expect(document.title).toBe('Coldspot: File problem'));
  });

  it('a fresh mount starts on the Landing with no workbook and no rule', async () => {
    const first = render(<App createService={serviceFor(WITH_FORMULA)} />);
    drop('b.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    first.unmount();
    render(<App createService={serviceFor(WITH_FORMULA)} />);
    expect(document.title).toBe('Coldspot: Open a sheet');
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
    expect(screen.queryByText('There are no rules to check.')).toBeNull();
  });
});
