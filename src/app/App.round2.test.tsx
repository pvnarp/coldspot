// @vitest-environment jsdom
// PR #89 review round 1 (Codex, head 40a9358): one test per finding, each shown to fail before its fix.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import { describePartialLoad } from '../model/summary';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';
import { addDirectionRule, chooseStep, findSayScreen } from '../testing/guidedFlow';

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

describe('finding 2: a rejected replacement open keeps the loaded workbook and its Rules', () => {
  // Task 17.1 (rule of task 6.4; Requirements 4.7, 6.1). The Say_Screen has no Drop_Zone, so a
  // replacement open starts from Step 1, which leaves the Say_Screen. Typed but unadded text on the
  // card is therefore not kept across it any more (changed behaviour, reported to the owner). What stays
  // and is asserted here: a rejection keeps the loaded workbook and the Rules already added.
  it('keeps the added Rule and the workbook', async () => {
    render(<App createService={serviceFor(GOOD)} />);
    drop('good.xlsx');
    await findSayScreen();
    await addDirectionRule();
    await screen.findByRole('button', { name: /^Remove/ });
    chooseStep(1);
    drop('notes.txt');
    await waitFor(() => expect(document.title).toBe('Coldspot: File problem'));
    chooseStep(2);
    await findSayScreen();
    expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(1);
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
    await findSayScreen();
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
