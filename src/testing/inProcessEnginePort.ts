import { EngineClient } from '../client/EngineClient';
import type { Finding } from '../model/findings';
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
  /**
   * The fake worker the client talks to now, so a test can read the requests it received. After
   * `close` and another load, this is the new worker.
   */
  readonly worker: FakeWorker;
  /** The findings of the load, with the notices it was given (PR #55 review round 1, blocking). */
  readonly findings: Finding[];
  /** Closes the client, which terminates its worker. */
  close(): void;
}

export interface InProcessEnginePortOptions extends FakeWorkerOptions {
  /** The importer's notices, passed to the load as `WorkbookService` does. */
  notices?: Finding[];
}

/**
 * Loads `model` into a new engine and returns a port that runs scenarios on it. Rejects when the
 * load does not give a fully loaded workbook, because the tests that use this need real evaluation.
 */
export async function createInProcessEnginePort(
  model: WorkbookModel,
  options: InProcessEnginePortOptions = {},
): Promise<InProcessEnginePort> {
  const { notices = [], ...workerOptions } = options;
  // A new worker for each one the client asks for, so a load after `close` does not reuse a
  // terminated worker (PR #55 review round 1, should fix 3).
  const workers: FakeWorker[] = [];
  const client = new EngineClient({
    createWorker: (): FakeWorker => {
      const worker = new FakeWorker(workerOptions);
      workers.push(worker);
      return worker;
    },
  });
  const outcome = await client.load(model, notices);
  if (outcome.status !== 'loaded') {
    client.close();
    throw new Error('internal: the in-process engine port needs a workbook that loads in full');
  }
  const findings = outcome.findings;
  return {
    port: createEnginePort(client),
    client,
    get worker(): FakeWorker {
      const worker = workers.at(-1);
      if (worker === undefined) throw new Error('internal: no worker was created');
      return worker;
    },
    findings,
    close: (): void => {
      client.close();
    },
  };
}
