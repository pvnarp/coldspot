// @vitest-environment jsdom
// PR #89 review round 2 (Codex, head b130282): one test per finding, each shown to fail before its fix.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { BytesOutcome } from '../client/boundedBytes';
import { describePartialLoad } from '../model/summary';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';
import { chooseStep, findSayScreen } from '../testing/guidedFlow';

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

interface Held {
  createService: () => WorkbookService;
  /** Holds the next byte read until release is called. */
  hold(): void;
  release(): void;
}

function rig(...models: WorkbookModel[]): Held {
  let count = 0;
  let holding = false;
  let gate: (() => void) | null = null;
  const createService = (): WorkbookService =>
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
      readBytes: async (): Promise<BytesOutcome> => {
        if (holding) {
          holding = false;
          await new Promise<void>((resolve) => {
            gate = resolve;
          });
        }
        return { status: 'bytes', bytes: new ArrayBuffer(8) };
      },
    });
  return {
    createService,
    hold: (): void => {
      holding = true;
    },
    release: (): void => {
      const open = gate;
      gate = null;
      if (open !== null) open();
    },
  };
}

function drop(name: string): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], name)] } });
}

describe('finding 1: a rejected file then a partial retry keeps the loaded workbook', () => {
  // Task 17.1 (rule of task 6.4; Requirements 4.7, 6.14): the Say_Screen has no Drop_Zone, so these opens
  // start from Step 1 and the typed draft is not kept across them (changed behaviour, reported to the
  // owner). The kept workbook and the partial-load entry of the retry are asserted instead.
  it('keeps the workbook through reject then partial load', async () => {
    render(<App createService={rig(GOOD, ALL_FAIL).createService} />);
    drop('good.xlsx');
    await findSayScreen();
    chooseStep(1);
    drop('notes.txt');
    await waitFor(() => expect(document.title).toBe('Coldspot: File problem'));
    drop('new.xlsx');
    await waitFor(() => expect(screen.getByTestId('partial-load-entry').textContent).toContain(PARTIAL_TEXT));
    chooseStep(2);
    await findSayScreen();
    expect(screen.getByRole('group', { name: 'Never goes down' })).toBeTruthy();
  });
});

describe('finding 2: a replacement load announces its busy text in a status node', () => {
  async function loaded(h: Held): Promise<void> {
    render(<App createService={h.createService} />);
    drop('good.xlsx');
    await findSayScreen();
    chooseStep(1);
  }
  const statusTexts = (): string[] => screen.queryAllByRole('status').map((node) => node.textContent ?? '');

  it('shows Reading your sheet during a held replacement file load and removes it after', async () => {
    const h = rig(GOOD, GOOD);
    await loaded(h);
    h.hold();
    drop('again.xlsx');
    await waitFor(() => expect(statusTexts()).toContain('Reading your sheet'));
    await act(async () => {
      h.release();
    });
    await waitFor(() => expect(statusTexts()).not.toContain('Reading your sheet'));
  });

  it('shows Opening the sample during a held replacement sample load and removes it after', async () => {
    const h = rig(GOOD, GOOD);
    await loaded(h);
    h.hold();
    fireEvent.click(screen.getByRole('button', { name: 'Findings tour', hidden: true }));
    await waitFor(() => expect(statusTexts()).toContain('Opening the sample'));
    await act(async () => {
      h.release();
    });
    await waitFor(() => expect(statusTexts()).not.toContain('Opening the sample'));
  });
});
