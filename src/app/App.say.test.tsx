// @vitest-environment jsdom
// Task 9.4 in the real App (Requirement 6, criteria 1, 9 to 11 and 13; Requirement 4, criterion 3; Requirement 1,
// criterion 8; Requirement 16, criterion 3). Limits: jsdom, fake workers and a fake byte reader; no real
// sample file is fetched and no layout is measured. A draft whose binding fails goes to the Fix_Screen
// (task 10.3; its cases are in App.fix.test.tsx).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';

afterEach(cleanup);

const MODEL: WorkbookModel = {
  fileName: 'say.xlsx',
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
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: MODEL, notices: [] }));
  }
  terminate(): void {}
}

function rig(): { createService: () => WorkbookService; runs: () => number } {
  let runs = 0;
  return {
    runs: () => runs,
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
        readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
      }),
  };
}

function drop(): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'say.xlsx')] } });
}

const heat = (): number => document.querySelectorAll('[data-heat]').length;
const direction = (): ReturnType<typeof within> => within(screen.getByRole('group', { name: 'Never goes down' }));

function fillDirection(input: string): void {
  const card = direction();
  const typeIn = (label: string, value: string): void => {
    fireEvent.change(card.getByLabelText(label), { target: { value } });
  };
  typeIn('Input cell', input);
  typeIn(`Try values for ${input} smallest`, '0');
  typeIn(`Try values for ${input} largest`, '3');
  typeIn(`Try values for ${input} step`, '1');
  typeIn('Watched cell', 'B1');
}

describe('the Say_Screen in the App', () => {
  it('a file with formulas shows the Say_Screen with no Rule, no Check button and no Heat_Button', async () => {
    const r = rig();
    render(<App createService={r.createService} />);
    drop();
    await screen.findByRole('heading', { name: 'Say what should hold' });
    expect(document.querySelectorAll('.say-rule')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
    expect(heat()).toBe(0);
    expect(r.runs()).toBe(0);
  });

  it('a sample from the list shows its Bundled_Rule as "Not checked yet" and starts no Check', async () => {
    const r = rig();
    render(<App createService={r.createService} />);
    fireEvent.click(screen.getByRole('button', { name: 'Other sample sheets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Planted mistake: more sales, less pay' }));
    await screen.findByRole('heading', { name: 'Say what should hold' });
    const items = document.querySelectorAll('.say-rule');
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain('Not checked yet');
    expect(within(items[0] as HTMLElement).getByRole('button', { name: /^Change/ })).toBeTruthy();
    expect(within(items[0] as HTMLElement).getByRole('button', { name: /^Remove/ })).toBeTruthy();
    expect(r.runs()).toBe(0);
    // Requirement 16, criterion 3: one Heat_Button over the whole document, the Top_Band included.
    expect(heat()).toBe(1);
  });

  it('adds a passing rule with the Toast, then "Check rules" starts one Check and leaves the Say_Screen', async () => {
    const r = rig();
    render(<App createService={r.createService} />);
    drop();
    await screen.findByRole('heading', { name: 'Say what should hold' });
    fillDirection('A1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    expect(screen.getByText('Rule added')).toBeTruthy();
    expect(document.querySelectorAll('.say-rule')).toHaveLength(1);
    expect(r.runs()).toBe(0);
    expect(heat()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Check rules' }));
    await waitFor(() => expect(r.runs()).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Say what should hold' })).toBeNull());
    // Requirement 32, item 6: the Overview shows "Rule 1 held" for the rule (was "Holds, N scenarios tried").
    await screen.findByText('Rule 1 held');
  });

  it('Remove takes the rule off the list', async () => {
    render(<App createService={rig().createService} />);
    drop();
    await screen.findByRole('heading', { name: 'Say what should hold' });
    fillDirection('A1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    fireEvent.click(screen.getByRole('button', { name: /^Remove/ }));
    expect(document.querySelectorAll('.say-rule')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
  });

  it('Change puts the rule back in its card and Add rule changes it, not a second rule', async () => {
    render(<App createService={rig().createService} />);
    drop();
    await screen.findByRole('heading', { name: 'Say what should hold' });
    fillDirection('A1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    // Edited for 24.0d (the file line now has a "Change" button on Step 2): the rule's Change is read in the rule list.
    fireEvent.click(within(document.querySelector('.say-rules') as HTMLElement).getByRole('button', { name: /^Change/ }));
    expect((direction().getByLabelText('Input cell') as HTMLInputElement).value).toBe('A1');
    // Changed in task 10.3 (Requirement 6, criterion 10; rule of task 6.4). Old edit: the watched cell was
    // set to A1, the same cell as the input, which fails the binding check; the interim path kept it
    // anyway. Now that edit goes to the Fix_Screen (App.fix.test.tsx), so this case edits a field that
    // still binds: the largest value to try. What it protects is unchanged: Change fills the card with
    // the rule and "Add rule" changes that rule, not a second one.
    fireEvent.change(direction().getByLabelText('Try values for A1 largest'), { target: { value: '4' } });
    fireEvent.click(direction().getByRole('button', { name: 'Add another rule' }));
    expect(document.querySelectorAll('.say-rule')).toHaveLength(1);
  });

  // Changed in task 10.3 (Requirement 6, criterion 10; Requirement 16, criterion 3; rule of task 6.4).
  // Old expectation: a draft whose binding fails was kept as a rule "Rule 1" on the Say_Screen, with no
  // Fix_Screen. New expectation: no rule is added and the Fix_Screen shows. What it protects is kept:
  // one Heat_Button over the whole document. The fix flow is in App.fix.test.tsx.
  it('sends a draft whose binding fails to the Fix_Screen and adds no rule', async () => {
    render(<App createService={rig().createService} />);
    drop();
    await screen.findByRole('heading', { name: 'Say what should hold' });
    fillDirection('not a cell');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    expect(screen.getByRole('heading', { name: 'This rule needs a fix' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Say what should hold' })).toBeNull();
    expect(document.querySelectorAll('.say-rule')).toHaveLength(0);
    expect(heat()).toBe(1);
  });
});
