import { EngineClient } from '../client/EngineClient';
import type { ScenarioPort } from '../rules/check/context';
import { createEnginePort } from '../rules/wiring/enginePort';
import type { WorkbookModel } from '../model/workbook';
import { FakeWorker } from './fakeWorker';
import type { FakeWorkerOptions } from './fakeWorker';

// A ScenarioPort over spec 1's real FormulaEngine, behind the engine host that the fake worker runs
// in process (task 16.2). Every run goes through the client, the host's request validation and the
// restore after each run, so a test sees what the page would see.
//
// Limit: it proves the control flow and the engine against the real host. It does not prove how a
// browser's Worker, structured clone or termination behave.

export interface InProcessEnginePort {
  readonly port: ScenarioPort;
  readonly client: EngineClient;
  /** The fake worker the client talks to, so a test can read the requests it received. */
  readonly worker: FakeWorker;
}

/**
 * Loads `model` into a new engine and returns a port that runs scenarios on it. Rejects when the
 * load does not give a fully loaded workbook, because the tests that use this need real evaluation.
 */
export async function createInProcessEnginePort(
  model: WorkbookModel,
  workerOptions: FakeWorkerOptions = {},
): Promise<InProcessEnginePort> {
  const worker = new FakeWorker(workerOptions);
  const client = new EngineClient({ createWorker: (): FakeWorker => worker });
  const outcome = await client.load(model, []);
  if (outcome.status !== 'loaded') {
    throw new Error('internal: the in-process engine port needs a workbook that loads in full');
  }
  return { port: createEnginePort(client), client, worker };
}
