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

// Task 13.10 (Requirements 10.1, 10.3, 10.16, 10.17, 16.3, 8.6) and the All_Clear part of task 17.1
// (Requirement 14.4). The App shows the Overview in place of the bridge after a Check ends. Limit:
// jsdom with fake workers. "Findings" and "See why it breaks" lead to the screens the bridge still
// renders until tasks 14.2 and 16.7.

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
const MODEL: WorkbookModel = {
  fileName: 'plain.xlsx',
  date1904: false,
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }] }],
  names: [],
  externalLinks: [],
};

class FakeImportWorker implements WorkerLike {
  terminated = false;
  handlers: WorkerHandlers | undefined;
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => {
      if (!this.terminated) this.handlers?.message({ id, type: 'imported', model: MODEL, notices: [] });
    });
  }
  terminate(): void {
    this.terminated = true;
  }
}

function createService(): WorkbookService {
  const engine = new EngineClient({ createWorker: (): WorkerLike => new FakeWorker({ onRequest: () => 'host' }) });
  const importer = new ImportClient({ createWorker: (): WorkerLike => new FakeImportWorker() });
  return new WorkbookService({ engine, importer, readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }) });
}

async function checked(): Promise<void> {
  render(<App createService={createService} />);
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'plain.xlsx')] } });
  const card = within(await screen.findByRole('group', { name: 'Never goes down' }, SLOW));
  fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'B1' } });
  fireEvent.change(card.getByRole('textbox', { name: 'Input cell' }), { target: { value: 'A1' } });
  const [from, to, step] = card.getAllByRole('spinbutton');
  fireEvent.change(from as HTMLElement, { target: { value: '0' } });
  fireEvent.change(to as HTMLElement, { target: { value: '3' } });
  fireEvent.change(step as HTMLElement, { target: { value: '1' } });
  fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
  await waitFor(() => {
    expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/);
  }, SLOW);
}

describe('The Overview in the App', () => {
  it('shows the All_Clear_State after a Check where the rule holds, with one Heat_Button in the document and no old panel', async () => {
    await checked();
    expect(document.title).toBe('Coldspot: All clear');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('All clear');
    expect(document.querySelectorAll('[data-heat]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Findings' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Rules' })).toBeNull();
    // J3: the only drop zone is the one in the Fixed it? row.
    expect(screen.getAllByTestId('drop-zone')).toHaveLength(1);
    expect(screen.getByTestId('drop-zone').closest('.recheck-row')).not.toBeNull();
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('"Add a rule" opens the Say_Screen, and the View_Switch changes the Screen only', async () => {
    await checked();
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    expect(document.title).toBe('Coldspot: Findings');
    fireEvent.click(screen.getByRole('button', { name: /3 See what breaks/ }));
    expect(document.title).toBe('Coldspot: All clear');
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }));
    expect(document.title).toBe('Coldspot: Say what should hold');
  });
});
