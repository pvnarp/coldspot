import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineClient, ENGINE_TIMEOUT_MS } from '../../client/EngineClient';
import type { WorkerLike } from '../../client/channel';
import type { ScenarioRequest } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { FakeWorker } from '../../testing/fakeWorker';
import type { FakeWorkerOptions } from '../../testing/fakeWorker';
import { createEnginePort } from './enginePort';

const model: WorkbookModel = {
  fileName: 'book.xlsx',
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

const request: ScenarioRequest = {
  inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }],
  outputs: [{ sheet: 'Sheet1', address: 'B1' }],
};

function rig(optionsFor: (generation: number) => FakeWorkerOptions = () => ({})): {
  client: EngineClient;
  workers: FakeWorker[];
} {
  const workers: FakeWorker[] = [];
  const client = new EngineClient({
    createWorker: (): WorkerLike => {
      const worker = new FakeWorker(optionsFor(workers.length + 1));
      workers.push(worker);
      return worker;
    },
  });
  return { client, workers };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createEnginePort', () => {
  it('turns an answered run into an outcome result', async () => {
    const { client } = rig();
    await client.load(model, []);
    const result = await createEnginePort(client).run(request);
    if (result.kind !== 'outcome') throw new Error('expected an outcome');
    expect(result.outcome.results).toEqual([{ kind: 'value', value: 6 }]);
  });

  it('turns a ScenarioRejectedError into a rejected result with its rejection', async () => {
    const { client } = rig();
    await client.load(model, []);
    const bad: ScenarioRequest = { inputs: [{ sheet: 'Nope', address: 'A1', value: 1 }], outputs: request.outputs };
    const result = await createEnginePort(client).run(bad);
    // The whole rejection, since its items give the plain-language text (PR #49 review round 1,
    // should fix 5).
    expect(result).toEqual({
      kind: 'rejected',
      rejection: {
        code: 'invalid_request',
        items: [{ list: 'inputs', position: 1, requestPosition: 1, sheet: 'Nope', address: 'A1', reasons: ['unknown_sheet'] }],
      },
    });
  });

  it('turns an EngineFailureError into an engineFailed result', async () => {
    const { client } = rig((): FakeWorkerOptions => ({ onRequest: (_m, index) => (index === 0 ? 'host' : 'silent') }));
    await client.load(model, []);
    const pending = createEnginePort(client).run(request);
    await vi.advanceTimersByTimeAsync(ENGINE_TIMEOUT_MS);
    expect(await pending).toEqual({ kind: 'engineFailed' });
  });

  it('passes an error that is none of the three results through unchanged', async () => {
    const boom = new Error('unrelated');
    const port = createEnginePort({ runScenario: () => Promise.reject(boom) });
    await expect(port.run(request)).rejects.toBe(boom);
  });

  it('never sees a late answer from a terminated worker', async () => {
    const { client, workers } = rig((generation) => ({
      onRequest: (_m, index) => (generation === 1 && index === 1 ? 'hold' : 'host'),
    }));
    await client.load(model, []);
    const port = createEnginePort(client);
    const first = port.run(request);
    await vi.advanceTimersByTimeAsync(ENGINE_TIMEOUT_MS);
    expect(await first).toEqual({ kind: 'engineFailed' });
    expect(workers[0]?.terminated).toBe(true);

    // The terminated worker answers late. Spec 1 drops it.
    workers[0]?.release();
    await vi.advanceTimersByTimeAsync(0);

    // A new load on a new worker, then a run: it gets its own answer, not the late one.
    await client.load(model, []);
    const second = await port.run({ ...request, inputs: [{ sheet: 'Sheet1', address: 'A1', value: 9 }] });
    if (second.kind !== 'outcome') throw new Error('expected an outcome');
    expect(second.outcome.results).toEqual([{ kind: 'value', value: 10 }]);
  });
});
