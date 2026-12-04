// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';

// Task 25.2 (cold-read-design, Requirement 37): the header brand and the footer's "Start a check" go
// to the start page, the same state as a fresh load, from Step 2 and from the Findings screen, and
// drop the shown workbook from view as the Step 1 tracker button does. Limit: jsdom with fake workers.

afterEach(cleanup);

const SLOW = { timeout: 5000 };
let errorSpy: MockInstance;
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  errorSpy.mockRestore();
});

const BOOK: WorkbookModel = {
  fileName: 'first.xlsx',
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

class ImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: BOOK, notices: [] }));
  }
  terminate(): void {}
}

function createService(): WorkbookService {
  return new WorkbookService({
    engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker({ onRequest: () => 'host' }) }),
    importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker() }),
    ownsEngine: true,
    readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
  });
}

function drop(name: string): void {
  const file = { name, size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [file] } });
}

async function toStepTwo(): Promise<void> {
  render(<App createService={createService} />);
  drop('first.xlsx');
  await screen.findByRole('group', { name: 'Never goes down' }, SLOW);
}

async function toFindings(): Promise<void> {
  await toStepTwo();
  const card = within(screen.getByRole('group', { name: 'Never goes down' }));
  fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'B1' } });
  fireEvent.change(card.getByRole('textbox', { name: 'Input cell' }), { target: { value: 'A1' } });
  const [from, to, step] = card.getAllByRole('spinbutton');
  fireEvent.change(from as HTMLElement, { target: { value: '0' } });
  fireEvent.change(to as HTMLElement, { target: { value: '3' } });
  fireEvent.change(step as HTMLElement, { target: { value: '1' } });
  fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
  await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/), SLOW);
  fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
  await waitFor(() => expect(document.title).toBe('Coldspot: Findings'));
}

function expectStartPage(): void {
  expect(document.title).toBe('Coldspot: Open a sheet');
  expect(screen.getByTestId('drop-zone')).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Never goes down' })).toBeNull();
  expect(screen.queryByRole('heading', { level: 1, name: 'Findings' })).toBeNull();
}

describe('the header brand link (Requirement 37)', () => {
  it('is named "Coldspot, back to start", starting with the visible text', async () => {
    render(<App createService={createService} />);
    const brand = screen.getByRole('button', { name: 'Coldspot, back to start' });
    expect(brand.textContent?.startsWith('Coldspot')).toBe(true);
    expect(brand.getAttribute('aria-label')?.startsWith(brand.textContent ?? '')).toBe(true);
  });

  it('goes to the start page from Step 2 and drops the workbook from view', async () => {
    await toStepTwo();
    fireEvent.click(screen.getByRole('button', { name: 'Coldspot, back to start' }));
    await waitFor(expectStartPage);
  });

  it('goes to the start page from the Findings screen and drops the workbook from view', async () => {
    await toFindings();
    fireEvent.click(screen.getByRole('button', { name: 'Coldspot, back to start' }));
    await waitFor(expectStartPage);
  });
});

describe('the footer "Start a check" (Requirement 37)', () => {
  it('goes to the start page from the Findings screen, like the brand', async () => {
    await toFindings();
    fireEvent.click(screen.getByRole('button', { name: 'Start a check' }));
    await waitFor(expectStartPage);
  });
});
