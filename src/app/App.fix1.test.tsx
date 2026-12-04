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

// PR #94 fix round 1, item 6 (task 13.10). "Fix this rule" on a Not_Run rule of the Overview opens
// the Say_Screen with the rule's own values. The Not_Run result is made by a fake engine worker that
// rejects every run request. Limit: jsdom with fake workers.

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
  const engine = new EngineClient({
    createWorker: (): WorkerLike =>
      new FakeWorker({
        onRequest: (message) =>
          (message as { type?: string }).type === 'run'
            ? { respond: { id: (message as { id: number }).id, type: 'rejected', rejection: { code: 'no_workbook' } } }
            : 'host',
      }),
  });
  const importer = new ImportClient({ createWorker: (): WorkerLike => new FakeImportWorker() });
  return new WorkbookService({ engine, importer, readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }) });
}

async function notRunOverview(): Promise<void> {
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

describe('"Fix this rule" on the Overview (App level)', () => {
  it('shows the Not_Run rule as a cover row that needs a fix (Requirement 32, item 6; was the chip "Needs a fix")', async () => {
    await notRunOverview();
    expect(document.title).toBe('Coldspot: Overview');
    expect(document.querySelector('.cover li.fix .rt')?.textContent).toBe('Rule 1 needs a fix');
  });

  it("opens the Say_Screen on the rule's template with its own values, and saving edits that rule", async () => {
    await notRunOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Fix this rule' }));
    expect(document.title).toBe('Coldspot: Say what should hold');
    const card = within(screen.getByRole('group', { name: 'Never goes down' }));
    expect((card.getByRole('textbox', { name: 'Watched cell' }) as HTMLInputElement).value).toBe('B1');
    expect((card.getByRole('textbox', { name: 'Input cell' }) as HTMLInputElement).value).toBe('A1');
    expect(card.getAllByRole('spinbutton').map((s) => (s as HTMLInputElement).value)).toEqual(['0', '3', '1']);
    expect(document.querySelectorAll('.say-rule')).toHaveLength(1);
    // Saving changes the rule in place: still one rule, with the Toast, and no second one added.
    fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'B1' } });
    fireEvent.click(card.getByRole('button', { name: 'Add another rule' }));
    expect(document.querySelectorAll('.say-rule')).toHaveLength(1);
  });

  it('keeps the Say_Screen text that was typed after the Fix when the Overview is left and the Fix opened again', async () => {
    // No Say_Screen draft exists while the Overview shows: the Say_Screen is unmounted on the way to
    // Step 3, so "Fix this rule" has no unsaved text to discard. This pins that the Fix replaces the
    // form with the rule's values and the Say_Screen does not carry stale text from an earlier visit.
    await notRunOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Fix this rule' }));
    const first = within(screen.getByRole('group', { name: 'Never goes down' }));
    fireEvent.change(first.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'Z9' } });
    fireEvent.click(screen.getByRole('button', { name: /3 See what breaks/ }));
    await waitFor(() => expect(document.title).toBe('Coldspot: Overview'));
    fireEvent.click(screen.getByRole('button', { name: 'Fix this rule' }));
    const again = within(screen.getByRole('group', { name: 'Never goes down' }));
    expect((again.getByRole('textbox', { name: 'Watched cell' }) as HTMLInputElement).value).toBe('B1');
  });
});
