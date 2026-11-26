// PR #55 review round 1. Limit: the fake worker runs the real host in process, so these tests say
// nothing about a browser's Worker or structured clone.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineClient } from '../client/EngineClient';
import { pivotTableFinding } from '../model/findings';
import type { OutputCell, ScenarioRequest } from '../model/results';
import { FormulaEngine } from '../engine/FormulaEngine';
import type { WorkbookModel } from '../model/workbook';
import { FakeWorker } from './fakeWorker';
import { createInProcessEnginePort } from './inProcessEnginePort';

afterEach(() => {
  vi.restoreAllMocks();
});

const MODEL: WorkbookModel = {
  fileName: 'small.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'S',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 10 } },
        { address: 'B1', kind: 'formula', formula: 'A1*2' },
        { address: 'C1', kind: 'formula', formula: 'B1+1' },
        { address: 'D1', kind: 'formula', formula: 'NOW()' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const OUTPUTS: OutputCell[] = [
  { sheet: 'S', address: 'A1' },
  { sheet: 'S', address: 'B1' },
  { sheet: 'S', address: 'C1' },
];

const request = (inputs: ScenarioRequest['inputs']): ScenarioRequest => ({ inputs, outputs: OUTPUTS });

async function values(run: Promise<unknown>): Promise<unknown> {
  const result = (await run) as { kind: string; outcome?: { results: unknown } };
  return result.kind === 'outcome' ? result.outcome?.results : result.kind;
}

const v = (value: number): { kind: 'value'; value: number } => ({ kind: 'value', value });

describe('PR #55 review round 1, blocking: the load findings reach the caller', () => {
  it('returns the findings of the load it made, with the notices it was given', async () => {
    const notice = pivotTableFinding('S');
    const made = await createInProcessEnginePort(MODEL, { notices: [notice] });
    const independent = await new EngineClient({ createWorker: () => new FakeWorker() }).load(MODEL, [notice]);
    if (independent.status !== 'loaded') throw new Error('the independent load did not load');
    expect(independent.findings.length).toBeGreaterThan(1);
    expect(made.findings).toEqual(independent.findings);
    made.close();
  });
});

describe('PR #55 review round 1, should fix 1: each run answers, and the next read is the original', () => {
  it('reads the changed values, then the original, then a rejection, then the original again', async () => {
    const { port, close } = await createInProcessEnginePort(MODEL);
    expect(await values(port.run(request([{ sheet: 'S', address: 'A1', value: 999 }])))).toEqual([v(999), v(1998), v(1999)]);
    expect(await values(port.run(request([])))).toEqual([v(10), v(20), v(21)]);
    expect(await values(port.run(request([{ sheet: 'S', address: 'B1', value: 1 }])))).toBe('rejected');
    expect(await values(port.run(request([])))).toEqual([v(10), v(20), v(21)]);
    close();
  });
});

describe('PR #55 review round 1, should fix 2: runs go through the worker host', () => {
  it('posts each run to the worker it loaded', async () => {
    const made = await createInProcessEnginePort(MODEL);
    await made.port.run(request([{ sheet: 'S', address: 'A1', value: 5 }]));
    const runs = made.worker.received.filter((m) => (m as { type: string }).type === 'run');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ type: 'run', request: { inputs: [{ sheet: 'S', address: 'A1', value: 5 }], outputs: OUTPUTS } });
    made.close();
  });

  it('gives engineFailed when the worker raises an error on a run', async () => {
    const { port, close } = await createInProcessEnginePort(MODEL, {
      onRequest: (message) => ((message as { type: string }).type === 'run' ? 'error' : 'host'),
    });
    expect(await port.run(request([]))).toEqual({ kind: 'engineFailed' });
    close();
  });
});

describe('PR #55 review round 1, should fix 3: the client is closed, and reloads on a new worker', () => {
  it('closes the client when the load is not full', async () => {
    const terminate = vi.spyOn(FakeWorker.prototype, 'terminate');
    await expect(
      createInProcessEnginePort(MODEL, {
        onRequest: (message) => ({ respond: { id: (message as { id: number }).id, type: 'partial', partialLoad: {} } }),
      }),
    ).rejects.toThrow('loads in full');
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it('terminates the worker on close, and a later load starts a new worker', async () => {
    const made = await createInProcessEnginePort(MODEL);
    const first = made.worker;
    made.close();
    expect(first.terminated).toBe(true);
    const again = await made.client.load(MODEL, []);
    expect(again.status).toBe('loaded');
    expect(made.worker).not.toBe(first);
    made.close();
  });
});

describe('PR #55 review round 2, should fix 1: a reload never serves the closed workbook', () => {
  it('uses a fresh engine after close, even when an engine was injected', async () => {
    const made = await createInProcessEnginePort(MODEL, { engine: new FormulaEngine() });
    made.close();
    const tooFar: WorkbookModel = {
      ...MODEL,
      sheets: [{ name: 'S', visibility: 'visible', cells: [{ address: 'A1048577', kind: 'constant', value: { type: 'number', value: 1 } }] }],
    };
    expect((await made.client.load(tooFar, [])).status).toBe('partial');
    const read = await made.port.run(request([]));
    expect(read.kind).toBe('rejected');
    if (read.kind === 'rejected') expect(read.rejection.code).toBe('no_workbook');
    made.close();
  });
});

describe('PR #55 review round 2, should fix 2: close settles a waiting run', () => {
  it('ends a held run as engineFailed when no failure listener is registered', async () => {
    const made = await createInProcessEnginePort(MODEL, {
      onRequest: (message) => ((message as { type: string }).type === 'run' ? 'hold' : 'host'),
    });
    const held = made.port.run(request([]));
    await vi.waitFor(() => expect(made.worker.held).toHaveLength(1));
    made.close();
    expect(await held).toEqual({ kind: 'engineFailed' });
  });
});

describe('PR #55 review round 2, should fix 3: the port keeps only the current worker', () => {
  it('names the terminated worker after close, and the new one after a reload', async () => {
    const made = await createInProcessEnginePort(MODEL);
    const first = made.worker;
    made.close();
    expect(made.worker).toBe(first);
    await made.client.load(MODEL, []);
    expect(made.worker).not.toBe(first);
    expect(made.worker.terminated).toBe(false);
    made.close();
  });
});
