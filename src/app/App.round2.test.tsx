// @vitest-environment jsdom
// PR #89 review round 1 (Codex, head 40a9358): one test per finding, each shown to fail before its fix.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
// Two sheets whose names differ only in case both fail, so the first load is partial with no workbook.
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

function serviceFor(...models: WorkbookModel[]): () => WorkbookService {
  let count = 0;
  return () =>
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

describe('finding 1: a partial first load stays visible', () => {
  it('shows the partial-load entry when no sheet loaded', async () => {
    render(<App createService={serviceFor(ALL_FAIL)} />);
    drop('new.xlsx');
    const entry = await screen.findByTestId('partial-load-entry');
    expect(entry.textContent).toContain(PARTIAL_TEXT);
    expect(screen.queryByRole('region', { name: 'Workbook summary' })).toBeNull();
  });
});

describe('finding 2: a rejected replacement open keeps unfinished rule drafts', () => {
  it('keeps text typed into a rule field', async () => {
    render(<App createService={serviceFor(GOOD)} />);
    drop('good.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
    // Task 9.4 (Requirements 6.2, 6.14): the draft is the text of the Say_Screen card Never goes down, which the retired New rule form held. The rejection and the kept text are unchanged.
    const form = screen.getByRole("group", { name: "Never goes down" });
    fireEvent.change(within(form).getByLabelText("Watched cell"), { target: { value: 'Sheet1!B1' } });
    drop('notes.txt');
    await waitFor(() => expect(document.title).toBe('Coldspot: File problem'));
    const again = screen.getByRole("group", { name: "Never goes down" });
    expect((within(again).getByLabelText("Watched cell") as HTMLInputElement).value).toBe('Sheet1!B1');
  });
});

describe('finding 3: a drop anywhere on the page is prevented', () => {
  const dataTransfer = { types: ['Files'], files: [new File(['x'], 'b.xlsx')] };

  it('prevents a drop and a dragover on body and on html', () => {
    render(<App createService={serviceFor(GOOD)} />);
    for (const target of [document.body, document.documentElement]) {
      expect(fireEvent.drop(target, { dataTransfer })).toBe(false);
      expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false);
    }
  });

  it('stops preventing after unmount', () => {
    const view = render(<App createService={serviceFor(GOOD)} />);
    view.unmount();
    expect(fireEvent.drop(document.body, { dataTransfer })).toBe(true);
  });

  it('still gives a drop on the Drop_Zone to the zone', async () => {
    render(<App createService={serviceFor(GOOD)} />);
    drop('good.xlsx');
    await screen.findByRole('region', { name: 'Workbook summary' });
  });
});

describe('finding 4: the drag-over state changes the Tint', () => {
  it('sets drop-zone-over on dragenter and the stylesheet defines a rule for it', () => {
    render(<App createService={serviceFor(GOOD)} />);
    const zone = screen.getByTestId('drop-zone');
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'] } });
    expect(zone.className).toContain('drop-zone-over');
    const css = readFileSync(join(process.cwd(), 'src/app/styles/screens.css'), 'utf8');
    expect(css).toMatch(/\.drop-zone-over\s*\{[^}]*background[^}]*var\(--tint-/);
  });
});
