// @vitest-environment jsdom
// Task 10.3 in the real App (Requirement 6, criterion 10; Requirement 7, criteria 1, 9, 10 and 12;
// Requirement 16, criterion 3). Limits: jsdom, fake workers and a fake byte reader; no layout, no
// real sample file. Focus is read from `document.activeElement`. A Change on a rule with several list
// entries cannot be made in the App without a bundled sample, so that merge is tested on its own in
// `guided/fixCheck.test.ts` and `SayScreen.change.test.tsx`.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
  fileName: 'fix.xlsx',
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

function createService(): WorkbookService {
  return new WorkbookService({
    engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker() }),
    importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker() }),
    ownsEngine: true,
    readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
  });
}

function drop(name = 'fix.xlsx'): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], name)] } });
}

const heat = (): number => document.querySelectorAll('[data-heat]').length;
const direction = (): ReturnType<typeof within> => within(screen.getByRole('group', { name: 'Never goes down' }));
const fixHeading = (): HTMLElement => screen.getByRole('heading', { name: 'This rule needs a fix' });
const addRule = (): HTMLButtonElement => screen.getByRole('button', { name: 'Add rule' });

function typeIn(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

// A Direction_Rule on the Say_Screen: the watched cell and the input cell as given, and 0 to 3 by 1.
function fillDirection(input: string, watched: string): void {
  const card = direction();
  const set = (label: string, value: string): void => {
    fireEvent.change(card.getByLabelText(label), { target: { value } });
  };
  set('Input cell', input);
  set(`Try values for ${input} smallest`, '0');
  set(`Try values for ${input} largest`, '3');
  set(`Try values for ${input} step`, '1');
  set('Watched cell', watched);
}

async function onSayScreen(): Promise<void> {
  render(<App createService={createService} />);
  drop();
  await screen.findByRole('heading', { name: 'Say what should hold' });
}

describe('a failing add goes to the Fix_Screen (6.10, 7.1, 7.9)', () => {
  it('adds no rule and shows the heading, the hint, the typed form and one Heat_Button', async () => {
    await onSayScreen();
    fillDirection('not a cell', 'B1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    expect(fixHeading()).toBeTruthy();
    expect(document.querySelectorAll('.say-rule')).toHaveLength(0);
    expect(document.title).toBe('Coldspot: Rule needs a fix');
    const items = Array.from(document.querySelectorAll('.fix-hint')).map((n) => n.textContent);
    expect(items).toEqual(['Sheet1!not a cell is not an address Coldspot can read. Write the address as a column letter and a row number.']);
    expect((screen.getByLabelText('Input cell') as HTMLInputElement).value).toBe('not a cell');
    expect((screen.getByLabelText('Watched cell') as HTMLInputElement).value).toBe('B1');
    expect(addRule().disabled).toBe(true);
    expect(heat()).toBe(1);
  });

  it('focuses the first slot at fault and links its hint', async () => {
    await onSayScreen();
    fillDirection('not a cell', 'B1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    const slot = screen.getByLabelText('Input cell');
    expect(document.activeElement).toBe(slot);
    expect(slot.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(slot.getAttribute('aria-describedby') ?? 'none')?.textContent).toContain('not a cell');
    expect(screen.getByLabelText('Watched cell').getAttribute('aria-invalid')).toBeNull();
  });
});

describe('fixing and returning (7.10, design "Rule edit")', () => {
  it('drops the hint when the slot is fixed, then Add rule adds and returns with the Toast', async () => {
    await onSayScreen();
    fillDirection('not a cell', 'B1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    typeIn('Input cell', 'A1');
    expect(document.querySelectorAll('.fix-hint')).toHaveLength(0);
    expect(screen.getByLabelText('Input cell').getAttribute('aria-invalid')).toBeNull();
    expect(addRule().disabled).toBe(false);
    fireEvent.click(addRule());
    await screen.findByRole('heading', { name: 'Say what should hold' });
    expect(document.querySelectorAll('.say-rule')).toHaveLength(1);
    expect(screen.getByText('Rule added')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Never goes down' }).getAttribute('data-shown')).toBe('true');
    expect((direction().getByLabelText('Input cell') as HTMLInputElement).value).toBe('');
    // The one Heat_Button of the Say_Screen is "Check rules", now that a rule exists (16.3).
    expect(heat()).toBe(1);
  });

  it('keeps a hint for a slot that is still wrong after another is fixed', async () => {
    await onSayScreen();
    fillDirection('A1', 'not a cell');
    fireEvent.change(direction().getByLabelText('Try values for A1 step'), { target: { value: '0' } });
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    expect(document.querySelectorAll('.fix-hint')).toHaveLength(2);
    typeIn('Watched cell', 'B1');
    const left = Array.from(document.querySelectorAll('.fix-hint')).map((n) => n.textContent ?? '');
    expect(left).toHaveLength(1);
    expect(left[0]).toContain('The step for');
    expect(addRule().disabled).toBe(true);
  });

  it('Back keeps the typed text on the draft template and adds nothing', async () => {
    await onSayScreen();
    fillDirection('not a cell', 'B1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the rules' }));
    await screen.findByRole('heading', { name: 'Say what should hold' });
    expect(document.querySelectorAll('.say-rule')).toHaveLength(0);
    expect(screen.queryByText('Rule added')).toBeNull();
    expect((direction().getByLabelText('Input cell') as HTMLInputElement).value).toBe('not a cell');
    expect(screen.getByRole('group', { name: 'Never goes down' }).getAttribute('data-shown')).toBe('true');
  });

  it('a failing Change goes to the Fix_Screen and the fix changes the rule, it adds none', async () => {
    await onSayScreen();
    fillDirection('A1', 'B1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    // Edited for 24.0d (the file line now has a "Change" button on Step 2): the rule's Change is read in the rule list.
    fireEvent.click(within(document.querySelector('.say-rules') as HTMLElement).getByRole('button', { name: /^Change/ }));
    fireEvent.change(direction().getByLabelText('Watched cell'), { target: { value: 'A1' } });
    fireEvent.click(direction().getByRole('button', { name: 'Add another rule' }));
    fixHeading();
    expect(document.querySelectorAll('.say-rule')).toHaveLength(0);
    typeIn('Watched cell', 'B1');
    fireEvent.click(addRule());
    await screen.findByRole('heading', { name: 'Say what should hold' });
    const items = document.querySelectorAll('.say-rule');
    expect(items).toHaveLength(1);
  });
});

describe('the Fix_Screen has no Drop_Zone (task 17.1)', () => {
  // Task 17.1 (rule of task 6.4; Requirements 6.10, 7.1): the old case checked that the Fix_Screen kept its
  // draft through a rejected open started from the bridge's Drop_Zone. The Fix_Screen has no Drop_Zone any
  // more, so no open can reach it. Changed behaviour, reported to the owner. The draft kept on Back is
  // covered by "Back keeps the typed text on the draft template and adds nothing" above.
  it('shows the Fix_Screen with its draft and no Drop_Zone', async () => {
    await onSayScreen();
    fillDirection('not a cell', 'B1');
    fireEvent.click(direction().getByRole('button', { name: 'Add rule' }));
    expect(fixHeading()).toBeTruthy();
    expect(screen.queryByTestId('drop-zone')).toBeNull();
    expect((screen.getByLabelText('Input cell') as HTMLInputElement).value).toBe('not a cell');
    expect(document.querySelectorAll('.fix-hint')).toHaveLength(1);
  });
});
