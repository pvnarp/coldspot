// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { addRuleAndCheck, chooseStep, expectWorkbookName, findSayScreen } from '../testing/guidedFlow';
import { App } from './App';

// Records every event the navigation reducer receives, so the test can see whether `openEnded` has
// been dispatched yet at the moment Step 3 is pressed.
const seen = vi.hoisted(() => ({ events: [] as string[] }));
vi.mock('./guided/navState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./guided/navState')>();
  return {
    ...actual,
    navReducer: (state: Parameters<typeof actual.navReducer>[0], event: Parameters<typeof actual.navReducer>[1]): ReturnType<typeof actual.navReducer> => {
      seen.events.push(event.type);
      return actual.navReducer(state, event);
    },
  };
});

// Fix round 1 for PR #100 (spec 3, Requirement 1, criterion 6: choosing an available Step shows that
// Step). When an open is rejected, the page shows the File_Problem in the commit that holds the
// rejection. The "open ended" bookkeeping then ran in a passive effect, a macrotask later. A Step the
// user chose in between was queued first and the late `openEnded` (rejected) sent the view back to
// Step 1. This test makes the window deterministic: a MutationObserver callback (a microtask after the
// commit, before React's passive effects run) presses Step 3 the moment the alert is in the DOM.
// Limits: jsdom and fake workers, so it checks the ordering, not a browser's timing.

const PLAIN: WorkbookModel = {
  fileName: 'plain.xlsx',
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
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: PLAIN, notices: [] }));
  }
  terminate(): void {}
}

function createService(): WorkbookService {
  return new WorkbookService({
    engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker({ onRequest: () => 'host' }) }),
    importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker() }),
    readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
  });
}

let spies: MockInstance[] = [];
beforeEach(() => {
  spies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  cleanup();
  for (const spy of spies) spy.mockRestore();
});

function drop(name: string): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [new File(['x'], name)] } });
}

describe('a Step chosen right after a rejected open', () => {
  it('is not sent back to Step 1 by the end of that open (Requirement 1, criterion 6)', async () => {
    render(<App createService={createService} />);
    drop('plain.xlsx');
    await findSayScreen();
    await addRuleAndCheck();
    chooseStep(1);
    let pressed = false;
    let endedAtPress: boolean | null = null;
    const observer = new MutationObserver(() => {
      if (pressed || screen.queryByRole('alert') === null) return;
      pressed = true;
      // The raced ordering: the alert is committed, the passive effect has not run, so `openEnded`
      // has not been dispatched. If it had, this run is not the race and the test fails below.
      endedAtPress = seen.events.includes('openEnded') && seen.events.lastIndexOf('openEnded') > seen.events.lastIndexOf('openStarted');
      chooseStep(3);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      // The observer runs as a microtask after the commit. React runs passive effects later, from its
      // scheduler, so the press comes first. `endedAtPress` checks that instead of assuming it.
      drop('notes.txt');
      await waitFor(() => expect(pressed).toBe(true), { timeout: 5000 });
      expect(endedAtPress).toBe(false);
      await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/), { timeout: 5000 });
      // The choice holds after the end of the open has been processed.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/);
      expect(screen.queryByRole('alert')).toBeNull();
      expectWorkbookName('plain.xlsx');
    } finally {
      observer.disconnect();
    }
  });
});
