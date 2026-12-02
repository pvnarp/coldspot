// @vitest-environment jsdom
// PR #92 review round 1 (Codex, head 4d3d2d3): one test per finding, each shown to fail before its fix.
// Limits: jsdom, fake workers and a fake byte reader; no layout. Focus is read from `document.activeElement`.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import { describePartialLoad } from '../model/summary';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';

afterEach(cleanup);

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function book(fileName: string, sheets: WorkbookModel['sheets']): WorkbookModel {
  return { fileName, date1904: false, sheets, names: [], externalLinks: [] };
}
const GOOD = book('good.xlsx', [
  { name: 'Sheet1', visibility: 'visible', cells: [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }] },
]);
// Two sheets whose names differ only in case both fail, so the load is partial and keeps the old workbook.
const ALL_FAIL = book('new.xlsx', [
  { name: 'Data', visibility: 'visible', cells: [num('A1', 1)] },
  { name: 'DATA', visibility: 'visible', cells: [num('A1', 2)] },
]);
const PARTIAL_TEXT = describePartialLoad('new.xlsx', [
  { name: 'Data', reason: 'duplicate_name' },
  { name: 'DATA', reason: 'duplicate_name' },
]).text;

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

function rig(...models: WorkbookModel[]): () => WorkbookService {
  let count = 0;
  return (): WorkbookService =>
    new WorkbookService({
      engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker() }),
      importer: new ImportClient({
        createWorker: (): WorkerLike => {
          const model = models[count] ?? GOOD;
          count += 1;
          return new ImportWorker(model);
        },
      }),
      ownsEngine: true,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
}

function drop(name: string): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], name)] } });
}

const direction = (): ReturnType<typeof within> => within(screen.getByRole('group', { name: 'Never goes down' }));
const bounds = (): ReturnType<typeof within> => within(screen.getByRole('group', { name: 'Stays between two numbers' }));
const addRule = (): HTMLButtonElement => screen.getByRole('button', { name: 'Add rule' });

function fillDirection(input: string, watched: string, step = '1'): void {
  const card = direction();
  const set = (label: string, value: string): void => {
    fireEvent.change(card.getByLabelText(label), { target: { value } });
  };
  set('Input cell', input);
  set(`Try values for ${input} smallest`, '0');
  set(`Try values for ${input} largest`, '3');
  set(`Try values for ${input} step`, step);
  set('Watched cell', watched);
}

// A Fix_Screen for a Direction_Rule whose input cell is not an address, then a rejected file.
async function onFixScreen(...models: WorkbookModel[]): Promise<void> {
  render(<App createService={rig(GOOD, ...models)} />);
  drop('good.xlsx');
  await screen.findByRole('heading', { name: 'Say what should hold' });
  fillDirection('not a cell', 'B1');
  fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
  await screen.findByRole('heading', { name: 'This rule needs a fix' });
}

// Drops a file that is rejected, waits for its File_Problem, then for the Fix_Screen to hold the page.
async function rejectedOpen(): Promise<void> {
  drop('notes.txt');
  await waitFor(() => expect(document.querySelector('.file-problem')).not.toBeNull());
  // The File_Problem shows before the page has reacted to the end of the open, so let that settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  await waitFor(() => expect(document.title).toBe('Coldspot: Rule needs a fix'));
}

describe('finding 1: a rejected open keeps the Fix_Screen at Step 2 with Back and Add rule working', () => {
  it('stays on the Fix_Screen, at Step 2, with the File_Problem shown', async () => {
    await onFixScreen();
    await rejectedOpen();
    expect(screen.getByRole('heading', { name: 'This rule needs a fix' })).toBeTruthy();
    expect(document.querySelector('.file-problem')).not.toBeNull();
  });

  it('Back returns to the Say_Screen with the typed text', async () => {
    await onFixScreen();
    await rejectedOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the rules' }));
    await screen.findByRole('heading', { name: 'Say what should hold' });
    expect((direction().getByLabelText('Input cell') as HTMLInputElement).value).toBe('not a cell');
  });

  it('Add rule on a corrected draft adds the rule, returns, and shows the Toast', async () => {
    await onFixScreen();
    await rejectedOpen();
    fireEvent.change(screen.getByLabelText('Input cell'), { target: { value: 'A1' } });
    expect(addRule().disabled).toBe(false);
    fireEvent.click(addRule());
    await screen.findByRole('heading', { name: 'Say what should hold' });
    expect(document.querySelectorAll('.say-rule')).toHaveLength(1);
    expect(screen.getByText('Rule added')).toBeTruthy();
  });
});

describe('finding 2: a partial replacement keeps the Fix_Screen draft', () => {
  it('shows the same text and hint after a partial load that keeps the old workbook', async () => {
    await onFixScreen(ALL_FAIL);
    drop('new.xlsx');
    await waitFor(() => expect(screen.getByTestId('partial-load-entry').textContent).toContain(PARTIAL_TEXT));
    expect(screen.getByRole('heading', { name: 'This rule needs a fix' })).toBeTruthy();
    expect((screen.getByLabelText('Input cell') as HTMLInputElement).value).toBe('not a cell');
    expect((screen.getByLabelText('Watched cell') as HTMLInputElement).value).toBe('B1');
    expect(document.querySelectorAll('.fix-hint')).toHaveLength(1);
  });
});

describe('finding 3: only the Probe_Range field at fault is marked (7.9)', () => {
  it('marks and focuses the step when smallest is 0, largest is 3 and the step is 0', async () => {
    render(<App createService={rig(GOOD)} />);
    drop('good.xlsx');
    await screen.findByRole('heading', { name: 'Say what should hold' });
    fillDirection('A1', 'B1', '0');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    await screen.findByRole('heading', { name: 'This rule needs a fix' });
    const field = (name: string): HTMLElement => screen.getByLabelText(`Try values for A1 ${name}`);
    expect(field('smallest').getAttribute('aria-invalid')).toBeNull();
    expect(field('largest').getAttribute('aria-invalid')).toBeNull();
    expect(field('step').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field('step'));
    const hint = document.getElementById(field('step').getAttribute('aria-describedby') ?? 'none');
    expect(hint?.textContent).toContain('The step for');
    expect(field('smallest').getAttribute('aria-describedby')).toBeNull();
  });
});

describe('finding 4: the hint names the text as typed (7.2)', () => {
  it('names abc, not NaN, for a Bounds number', async () => {
    render(<App createService={rig(GOOD)} />);
    drop('good.xlsx');
    await screen.findByRole('heading', { name: 'Say what should hold' });
    const card = bounds();
    const set = (label: string, value: string): void => {
      fireEvent.change(card.getByLabelText(label), { target: { value } });
    };
    set('Watched cell', 'B1');
    set('Lower value', 'abc');
    set('Upper value', '10');
    set('Input cells', 'A1');
    set('Try values for A1 smallest', '0');
    set('Try values for A1 largest', '3');
    set('Try values for A1 step', '1');
    fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
    await screen.findByRole('heading', { name: 'This rule needs a fix' });
    const items = Array.from(document.querySelectorAll('.fix-hint')).map((n) => n.textContent ?? '');
    expect(items).toEqual(['abc is not a number Coldspot can use. Type a plain number, with digits only.']);
    expect(document.body.textContent).not.toContain('NaN');
  });
});
