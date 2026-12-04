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

// Records every action at the dispatch boundary: the `dispatch` function that `useReducer` returns for
// the navigation reducer is wrapped, so an action is logged when it is dispatched, before React
// queues and reduces it. Every other `useReducer` call passes through unchanged. A log of reductions
// would miss a queued `openEnded` that React has not reduced yet.
const dispatched = vi.hoisted(() => ({ types: [] as string[] }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const nav = await import('./guided/navState');
  type Dispatch = (action: { type: string }) => void;
  const real = actual.useReducer as unknown as (reducer: unknown, ...args: unknown[]) => [unknown, Dispatch];
  const useReducer = (reducer: unknown, ...args: unknown[]): [unknown, Dispatch] => {
    const [value, dispatch] = real(reducer, ...args);
    const wrapped = actual.useMemo<Dispatch>(
      () =>
        reducer === nav.navReducer
          ? (action): void => {
              dispatched.types.push(action.type);
              dispatch(action);
            }
          : dispatch,
      [dispatch, reducer],
    );
    return [value, wrapped];
  };
  return { ...actual, useReducer };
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
  dispatched.types.length = 0;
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
    let mark = 0;
    const observer = new MutationObserver(() => {
      if (pressed || screen.queryByRole('alert') === null) return;
      pressed = true;
      // The raced ordering: the alert is committed, the passive effect has not run, so `openEnded`
      // has not been dispatched since the last `openStarted`. If it had, this run is not the race and
      // the test fails below.
      endedAtPress = dispatched.types.lastIndexOf('openEnded') > dispatched.types.lastIndexOf('openStarted');
      mark = dispatched.types.length;
      chooseStep(3);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      // The observer runs as a microtask after the commit. React runs passive effects later, from its
      // scheduler, so the press comes first. `endedAtPress` checks that instead of assuming it.
      drop('notes.txt');
      await waitFor(() => expect(pressed).toBe(true), { timeout: 5000 });
      expect(endedAtPress).toBe(false);
      // The press settles the ended open first: `openEnded`, then `stepChosen`, and no second
      // `openEnded` from the effect that still holds the earlier render.
      const afterPress = dispatched.types.slice(mark);
      expect(afterPress.slice(0, 2)).toEqual(['openEnded', 'stepChosen']);
      await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/), { timeout: 5000 });
      // The choice holds after the end of the open has been processed.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/);
      // A rejected open from Step 1 is not a drop on the Fixed it? row, so no alert shows on the Overview.
      expect(screen.queryByRole('alert')).toBeNull();
      expect(dispatched.types.slice(mark).filter((type) => type === 'openEnded')).toHaveLength(1);
      expectWorkbookName('plain.xlsx');
    } finally {
      observer.disconnect();
    }
  });
});
