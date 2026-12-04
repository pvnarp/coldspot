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

// Task 16.7 (Requirements 13.1, 13.5, 13.9, 13.10, 13.15, 16.3): the Finding_Detail in the real App,
// opened from "See the details" and "See why it breaks". A real in-process engine answers the
// scenarios; the import is a fake. Limit: jsdom; the clipboard is a fake on `navigator`. A rule
// changed or removed while its detail is open is covered by the `screenFor` row 7 cases in
// `navState.test.ts`, since the detail page offers no way to change a rule.

afterEach(cleanup);

const SLOW = { timeout: 5000 };
let errorSpy: MockInstance;
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  errorSpy.mockRestore();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const fx = (address: string, formula: string): CellModel => ({ address, kind: 'formula', formula });
// B1 falls as A1 rises (direction rule breaks); C1 is twice A1 (a bounds rule breaks above 4).
const MODEL: WorkbookModel = {
  fileName: 'plain.xlsx',
  date1904: false,
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [num('A1', 1), fx('B1', '10-A1'), fx('C1', '2*A1')] }],
  names: [],
  externalLinks: [],
};

class FakeImportWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: MODEL, notices: [] }));
  }
  terminate(): void {}
}

function createService(): WorkbookService {
  const engine = new EngineClient({ createWorker: (): WorkerLike => new FakeWorker({ onRequest: () => 'host' }) });
  const importer = new ImportClient({ createWorker: (): WorkerLike => new FakeImportWorker() });
  return new WorkbookService({ engine, importer, readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }) });
}

function setClipboard(value: unknown): void {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

function fill(card: ReturnType<typeof within>, fields: Record<string, string>, range: [string, string, string]): void {
  for (const [name, value] of Object.entries(fields)) {
    fireEvent.change(card.getByRole('textbox', { name }), { target: { value } });
  }
  const spins = card.getAllByRole('spinbutton');
  const last = spins.slice(-3);
  range.forEach((value, i) => fireEvent.change(last[i] as HTMLElement, { target: { value } }));
}

async function openedDirection(): Promise<void> {
  render(<App createService={createService} />);
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'plain.xlsx')] } });
  const card = within(await screen.findByRole('group', { name: 'Never goes down' }, SLOW));
  fill(card, { 'Watched cell': 'B1', 'Input cell': 'A1' }, ['0', '3', '1']);
  fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
  await waitFor(() => expect(document.title).toBe('Coldspot: Overview'), SLOW);
}

describe('The Finding_Detail in the App', () => {
  it('opens from "See the details" with the Rule_Sentence as the focused heading, and Back returns to the Results_View', async () => {
    await openedDirection();
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    fireEvent.click(await screen.findByRole('button', { name: 'See the details' }));
    expect(document.title).toBe('Coldspot: Finding detail');
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toMatch(/should never go down|never go down/i);
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText(/^Broken at Sheet1!B1$/)).toBeTruthy();
    expect(document.querySelectorAll('[data-heat]')).toHaveLength(1);
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Rules' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to findings' }));
    expect(document.title).toBe('Coldspot: Findings');
    expect(screen.getByRole('heading', { level: 1, name: 'Findings' })).toBeTruthy();
  });

  it('opens from the broken rule row on the Overview (J3), and from the first broken map tile', async () => {
    await openedDirection();
    fireEvent.click(document.querySelector('.cover li.broken button') as HTMLElement);
    expect(document.title).toBe('Coldspot: Finding detail');
    fireEvent.click(screen.getByRole('button', { name: 'Back to findings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open details for Sheet1!B1, which broke a rule' }));
    expect(document.title).toBe('Coldspot: Finding detail');
  });

  it('copies the Copy_Text through the clipboard only on the press and shows the Toast', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard({ writeText });
    await openedDirection();
    fireEvent.click(document.querySelector('.cover li.broken button') as HTMLElement);
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Copied the breaking input'));
    expect(writeText).toHaveBeenCalledTimes(1);
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toMatch(/^Sheet1!A1 = [\d.]+\n\nSheet1!A1 = [\d.]+$/);
  });

  it('shows the failure Toast and the CopyBlock when the clipboard API is missing', async () => {
    setClipboard(undefined);
    await openedDirection();
    fireEvent.click(document.querySelector('.cover li.broken button') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('Could not copy. Select the text below and copy it yourself.'),
    );
    expect((screen.getByRole('textbox', { name: 'Breaking input to copy' }) as HTMLTextAreaElement).readOnly).toBe(true);
  });

  it('shows the same failure when the write is refused', async () => {
    setClipboard({ writeText: () => Promise.reject(new Error('denied')) });
    await openedDirection();
    fireEvent.click(document.querySelector('.cover li.broken button') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
    await screen.findByRole('textbox', { name: 'Breaking input to copy' }, SLOW);
  });

  it('fills the before side for a Bounds result with the Watched_Cell output at load', async () => {
    render(<App createService={createService} />);
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'plain.xlsx')] } });
    const card = within(await screen.findByRole('group', { name: 'Stays between two numbers' }, SLOW));
    fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'C1' } });
    fireEvent.change(card.getByRole('textbox', { name: 'Input cells' }), { target: { value: 'A1' } });
    fireEvent.change(card.getByRole('textbox', { name: 'Lower value' }), { target: { value: '0' } });
    fireEvent.change(card.getByRole('textbox', { name: 'Upper value' }), { target: { value: '4' } });
    const spins = card.getAllByRole('spinbutton').slice(-3);
    ['0', '3', '1'].forEach((value, i) => fireEvent.change(spins[i] as HTMLElement, { target: { value } }));
    fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
    await waitFor(() => expect(document.title).toBe('Coldspot: Overview'), SLOW);
    fireEvent.click(document.querySelector('.cover li.broken button') as HTMLElement);
    const before = within(await screen.findByRole('region', { name: 'before' }));
    // A1 loads at 1, so C1 is 2 before the break.
    await waitFor(() => expect(before.getByText('Sheet1!C1')).toBeTruthy(), SLOW);
    expect(before.getByText('2.00')).toBeTruthy();
    expect(before.getByText('Sheet1!A1')).toBeTruthy();
  });
});
