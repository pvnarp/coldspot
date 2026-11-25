import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScenarioRejectedError } from '../engine/validateRequest';
import { describeEngineFailure } from '../model/rejections';
import type { EngineFailure } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { armableRestoreEngine, arbEventSequence, FAULT_KINDS } from '../testing/arbEventSequence';
import type { EventSequence, FaultKind, InjectedFault, RequestStep, RestoreSwitch, Round } from '../testing/arbEventSequence';
import { FakeWorker, restoreFailingEngine } from '../testing/fakeWorker';
import type { FakeAction, FakeWorkerOptions } from '../testing/fakeWorker';
import type { WorkerLike } from './channel';
import { EngineClient, EngineFailureError, ENGINE_TIMEOUT_MS } from './EngineClient';

// Property 27: Engine failure always discards and recovers. This file runs through Vitest in the
// container (the session is headless); it is not a run in the Kiro IDE. The discard of the
// workbook and the message banner belong to tasks 20.10 and 24.2 and are not asserted here.

const RUN_INPUT = 5;

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}

// B1 = A1 + constant, so the value of a run (5 + constant) names the load that produced it.
function book(constant: number): WorkbookModel {
  const cells: CellModel[] = [num('A1', 1), { address: 'B1', kind: 'formula', formula: `A1+${constant}` }];
  return { fileName: 'book.xlsx', date1904: false, sheets: [{ name: 'Sheet1', visibility: 'visible', cells }], names: [], externalLinks: [] };
}

const runB1: ScenarioRequest = {
  inputs: [{ sheet: 'Sheet1', address: 'A1', value: RUN_INPUT }],
  outputs: [{ sheet: 'Sheet1', address: 'B1' }],
};

type Settled = 'pending' | 'resolved' | 'rejected';

function watch<T>(promise: Promise<T>): { state: () => Settled; value: () => Promise<unknown> } {
  let state: Settled = 'pending';
  const settled = promise.then(
    (value): unknown => {
      state = 'resolved';
      return value;
    },
    (error: unknown): unknown => {
      state = 'rejected';
      return error;
    },
  );
  return { state: () => state, value: () => settled };
}

// What a request must settle as. Written from the sequence and a small model of the client, not by
// reading the client.
type Expectation =
  | { type: 'loaded' }
  | { type: 'ran'; value: number }
  | { type: 'noWorkbook' }
  | { type: 'failed'; failure: EngineFailure };

interface Model {
  alive: boolean;
  generation: number;
  loadedConstant: number | undefined;
  posted: number;
}

function failureFor(fault: InjectedFault): EngineFailure | undefined {
  switch (fault.kind) {
    case 'error':
    case 'messageerror':
      return { kind: 'worker_error' };
    case 'terminated':
    case 'silent':
      return { kind: 'timeout', afterMs: 10000 };
    case 'fault':
      return { kind: 'fault', code: fault.code };
    case 'restoreThrows':
    case 'restoreDiffers':
      return { kind: 'fault', code: 'restore_exception' };
    case 'none':
      return undefined;
  }
}

interface Plan {
  expectations: Expectation[];
  failedAt: number | undefined;
  // Whether any request of the round reached a worker.
  usedWorker: boolean;
}

// Moves the model through one round and says what each request must do. A restore fault only
// fires on a run that reaches a loaded workbook; on a load, or a run with nothing loaded, it
// injects nothing. The fault is injected into the request posted at `faultAt` (the rig counts
// posted requests).
//
// Worker start, from the design's Client state table: before any worker (`idle`) any request
// starts one; after a failure (`failed`) only a load does, and a run before it is the no_workbook
// rejection with no worker made. Changed from "any request restarts" for PR #34 review round 1,
// blocking 2 (owner decision 2026-11-25, "Fix the group 20 review, models included").
function planRound(model: Model, round: Round): Plan {
  const expectations: Expectation[] = [];
  let failedAt: number | undefined;
  let failure: EngineFailure | undefined;
  let postedInRound = 0;
  round.requests.forEach((step: RequestStep, index) => {
    if (failure !== undefined) {
      expectations.push({ type: 'failed', failure });
      return;
    }
    if (!model.alive) {
      if (step.kind === 'run' && model.generation > 0) {
        expectations.push({ type: 'noWorkbook' });
        return;
      }
      model.alive = true;
      model.generation += 1;
      model.loadedConstant = undefined;
      model.posted = 0;
    }
    const postedIndex = postedInRound;
    postedInRound += 1;
    const isRestore = round.fault.kind === 'restoreThrows' || round.fault.kind === 'restoreDiffers';
    const applies =
      postedIndex === round.faultAt &&
      round.fault.kind !== 'none' &&
      (!isRestore || (step.kind === 'run' && model.loadedConstant !== undefined));
    model.posted += 1;
    if (applies) {
      failure = failureFor(round.fault);
      failedAt = index;
      model.alive = false;
      if (failure !== undefined) expectations.push({ type: 'failed', failure });
      return;
    }
    if (step.kind === 'load') {
      model.loadedConstant = step.constant;
      expectations.push({ type: 'loaded' });
    } else if (model.loadedConstant === undefined) {
      expectations.push({ type: 'noWorkbook' });
    } else {
      expectations.push({ type: 'ran', value: RUN_INPUT + model.loadedConstant });
    }
  });
  return { expectations, failedAt, usedWorker: postedInRound > 0 };
}

interface Rig {
  client: EngineClient;
  workers: FakeWorker[];
  failures: EngineFailure[];
  setRound: (round: Round) => void;
}

function makeRig(): Rig {
  const workers: FakeWorker[] = [];
  const failures: EngineFailure[] = [];
  const switches: RestoreSwitch[] = [];
  const state: { round: Round | undefined; posted: number } = { round: undefined, posted: 0 };

  function action(generation: number, message: unknown): FakeAction {
    const round = state.round;
    const posted = state.posted;
    state.posted += 1;
    // Only the request at `faultAt` may break a restore: any other request disarms the engine.
    const own = switches[generation - 1];
    if (own !== undefined) own.mode = 'none';
    if (round === undefined || posted !== round.faultAt) return 'host';
    const fault = round.fault;
    switch (fault.kind) {
      case 'none':
        return 'host';
      case 'error':
        return 'error';
      case 'messageerror':
        return 'messageerror';
      case 'silent':
        return 'silent';
      case 'terminated':
        workers[generation - 1]?.terminate();
        return 'host';
      case 'fault': {
        const id = (message as { id: number }).id;
        return { respond: { id: fault.idMatches ? id : 0, type: 'fault', fault: { category: 'engine', code: fault.code } } };
      }
      case 'restoreThrows':
      case 'restoreDiffers': {
        const target = switches[generation - 1];
        if (target !== undefined && (message as { type?: unknown }).type === 'run') {
          target.mode = fault.kind === 'restoreThrows' ? 'throws' : 'differs';
        }
        return 'host';
      }
    }
  }

  const client = new EngineClient({
    createWorker: (): WorkerLike => {
      const generation = workers.length + 1;
      const armed: RestoreSwitch = { mode: 'none' };
      switches.push(armed);
      const options: FakeWorkerOptions = {
        engine: armableRestoreEngine(armed),
        onRequest: (message) => action(generation, message),
      };
      const worker = new FakeWorker(options);
      workers.push(worker);
      return worker;
    },
  });
  client.onFailure((failure) => failures.push(failure));
  return {
    client,
    workers,
    failures,
    setRound: (round): void => {
      state.round = round;
      state.posted = 0;
      for (const armed of switches) armed.mode = 'none';
    },
  };
}

function issue(client: EngineClient, step: RequestStep): ReturnType<typeof watch> {
  return watch<unknown>(step.kind === 'load' ? client.load(book(step.constant), []) : client.runScenario(runB1));
}

async function check(expectation: Expectation, outcome: ReturnType<typeof watch>): Promise<void> {
  const value = await outcome.value();
  switch (expectation.type) {
    case 'loaded':
      expect(outcome.state()).toBe('resolved');
      expect(value).toEqual({
        status: 'loaded',
        summary: { fileName: 'book.xlsx', sheets: [{ name: 'Sheet1', visibility: 'visible', formulaCellCount: 1 }] },
        findings: [],
      });
      return;
    case 'ran':
      expect(outcome.state()).toBe('resolved');
      expect(value).toEqual({ results: [{ kind: 'value', value: expectation.value }], runDurationMs: expect.any(Number) as unknown });
      return;
    case 'noWorkbook':
      expect(outcome.state()).toBe('rejected');
      expect(value).toBeInstanceOf(ScenarioRejectedError);
      expect((value as ScenarioRejectedError).rejection).toEqual({ code: 'no_workbook' });
      return;
    case 'failed': {
      expect(outcome.state()).toBe('rejected');
      expect(value).toBeInstanceOf(EngineFailureError);
      const error = value as EngineFailureError;
      expect(error.failure).toEqual(expectation.failure);
      expect(error.message).toBe(describeEngineFailure(expectation.failure));
      // A failed request carries no Cell_Results and no Run_Duration.
      expect('results' in error).toBe(false);
      expect('runDurationMs' in error).toBe(false);
    }
  }
}

async function playSequence(sequence: EventSequence): Promise<void> {
  const rig = makeRig();
  const model: Model = { alive: false, generation: 0, loadedConstant: undefined, posted: 0 };
  const recovery: Round = { requests: [{ kind: 'load', constant: 777 }, { kind: 'run' }], faultAt: 99, fault: { kind: 'none' } };
  let lastRun: unknown;

  for (const round of [...sequence, recovery]) {
    rig.setRound(round);
    const failuresBefore = rig.failures.length;
    const plan = planRound(model, round);
    const outcomes = round.requests.map((step) => issue(rig.client, step));
    // The worker of this round is made when the first request arrives, so the generation is
    // already known.
    expect(rig.client.generation).toBe(model.generation);
    expect(rig.workers).toHaveLength(model.generation);
    const worker = rig.workers[model.generation - 1];
    if (worker === undefined) throw new Error('no worker for this round');

    const kind = round.fault.kind;
    const timesOut = plan.failedAt !== undefined && (kind === 'silent' || kind === 'terminated');
    if (plan.failedAt !== undefined && timesOut) {
      await Promise.all(outcomes.slice(0, plan.failedAt).map((o) => o.value()));
      // Both sides of the limit: 9 999 ms is still waiting, 10 000 ms fails.
      await vi.advanceTimersByTimeAsync(ENGINE_TIMEOUT_MS - 1);
      expect(outcomes[plan.failedAt]?.state()).toBe('pending');
      expect(rig.failures).toHaveLength(failuresBefore);
      await vi.advanceTimersByTimeAsync(1);
    }
    for (let i = 0; i < outcomes.length; i += 1) {
      const outcome = outcomes[i];
      const expectation = plan.expectations[i];
      if (outcome === undefined || expectation === undefined) throw new Error('missing request');
      await check(expectation, outcome);
    }

    // One failure, exactly, and only when a fault fired.
    const expectedFailure = plan.expectations.find((e) => e.type === 'failed');
    if ((expectedFailure === undefined || expectedFailure.type !== 'failed') && !plan.usedWorker) {
      // Only runs after a failure: each was the no_workbook rejection and no worker was made.
      expect(rig.failures).toHaveLength(failuresBefore);
      expect(rig.client.state).toBe('failed');
    } else if (expectedFailure === undefined || expectedFailure.type !== 'failed') {
      expect(rig.failures).toHaveLength(failuresBefore);
      expect(rig.client.state).toBe('ready');
      expect(worker.terminated).toBe(false);
    } else {
      expect(rig.failures.slice(failuresBefore)).toEqual([expectedFailure.failure]);
      expect(rig.client.state).toBe('failed');
      expect(worker.terminated).toBe(true);
      // Requests behind the failed one were never posted.
      expect(worker.received).toHaveLength(model.posted);
      // A late answer from the discarded worker changes nothing.
      worker.deliver({ id: 1, type: 'loaded', summary: { fileName: 'late.xlsx', sheets: [] }, findings: [] });
      await vi.advanceTimersByTimeAsync(0);
      expect(rig.failures.slice(failuresBefore)).toEqual([expectedFailure.failure]);
      expect(rig.client.generation).toBe(model.generation);
    }
    if (round === recovery) lastRun = await outcomes[1]?.value();
  }

  // Recovery: the results after any history equal those of a client that never failed.
  const fresh = makeRig();
  fresh.setRound(recovery);
  await fresh.client.load(book(777), []);
  const freshRun = await fresh.client.runScenario(runB1);
  expect(lastRun).toEqual({ results: freshRun.results, runDurationMs: expect.any(Number) as unknown });
  expect(freshRun.results).toEqual([{ kind: 'value', value: RUN_INPUT + 777 }]);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const load = (constant: number): RequestStep => ({ kind: 'load', constant });
const run: RequestStep = { kind: 'run' };

// Examples that pin the shapes the coverage floors need, whatever the random seed.
const EXAMPLES: EventSequence[] = [
  [{ requests: [load(1), run, run], faultAt: 1, fault: { kind: 'restoreThrows' } }],
  [{ requests: [load(2), run, run], faultAt: 1, fault: { kind: 'restoreDiffers' } }],
  [{ requests: [load(3), run], faultAt: 1, fault: { kind: 'silent' } }],
  [{ requests: [load(4), run], faultAt: 0, fault: { kind: 'terminated' } }],
  [{ requests: [run, load(5)], faultAt: 0, fault: { kind: 'error' } }],
  // A run after a failure is no_workbook and makes no worker; the next load does (blocking 2).
  [
    { requests: [load(8), run], faultAt: 1, fault: { kind: 'error' } },
    { requests: [run, run], faultAt: 0, fault: { kind: 'error' } },
    { requests: [run, load(9), run], faultAt: 1, fault: { kind: 'none' } },
  ],
  [{ requests: [load(6), run], faultAt: 1, fault: { kind: 'messageerror' } }],
  [{ requests: [load(7), run], faultAt: 0, fault: { kind: 'fault', code: 'load_exception', idMatches: false } }],
  [{ requests: [load(8), run], faultAt: 1, fault: { kind: 'fault', code: 'run_exception', idMatches: true } }],
  [
    { requests: [load(9), run], faultAt: 1, fault: { kind: 'error' } },
    { requests: [run, load(10), run], faultAt: 3, fault: { kind: 'none' } },
  ],
];

describe('Property 27: Engine failure always discards and recovers', () => {
  // Feature: workbook-import-formula-runner, Property 27: Engine failure always discards and recovers
  it('Feature: workbook-import-formula-runner, Property 27: Engine failure always discards and recovers', async () => {
    await fc.assert(
      fc.asyncProperty(arbEventSequence, async (sequence) => {
        await playSequence(sequence);
      }),
      { numRuns: 150, examples: EXAMPLES.map((sequence) => [sequence] as [EventSequence]) },
    );
  });

  // The coverage floors read a fixed-seed sample and the examples, not the random run, so they do
  // not depend on the random seed (task 18.3).
  it('the fixed sample and the examples cover every fault kind, a restore failure with a request waiting, and a timeout on a run', () => {
    const sample = fc.sample(arbEventSequence, { seed: 27, numRuns: 400 });
    const rounds = [...sample.flat(), ...EXAMPLES.flat()];
    const fires = (round: Round): boolean => round.faultAt < round.requests.length;
    const seen = new Set<FaultKind>(rounds.filter(fires).map((round) => round.fault.kind));
    for (const kind of FAULT_KINDS) expect(seen.has(kind)).toBe(true);
    const restoreWithWaiting = rounds.filter(
      (round) =>
        (round.fault.kind === 'restoreThrows' || round.fault.kind === 'restoreDiffers') &&
        round.requests[round.faultAt]?.kind === 'run' &&
        round.faultAt < round.requests.length - 1,
    );
    expect(restoreWithWaiting.length).toBeGreaterThanOrEqual(1);
    const silentRun = rounds.filter((round) => round.fault.kind === 'silent' && round.requests[round.faultAt]?.kind === 'run');
    expect(silentRun.length).toBeGreaterThanOrEqual(1);
    expect(rounds.some((r) => r.fault.kind === 'fault' && fires(r) && !r.fault.idMatches)).toBe(true);
  });
});

describe('Restore failure (7.9)', () => {
  it.each(['throws', 'differs'] as const)(
    'a restore that %s: runScenario rejects with an EngineFailureError of kind fault with code restore_exception, and the request waiting behind it is rejected too (13.2)',
    async (mode) => {
      const failures: EngineFailure[] = [];
      const workers: FakeWorker[] = [];
      const client = new EngineClient({
        createWorker: (): WorkerLike => {
          const worker = new FakeWorker(workers.length === 0 ? { engine: restoreFailingEngine(mode) } : {});
          workers.push(worker);
          return worker;
        },
      });
      client.onFailure((failure) => failures.push(failure));
      expect((await client.load(book(1), [])).status).toBe('loaded');
      const first = watch(client.runScenario(runB1));
      const second = watch(client.runScenario(runB1));
      const expected: EngineFailure = { kind: 'fault', code: 'restore_exception' };
      const firstError = await first.value();
      const secondError = await second.value();
      expect(first.state()).toBe('rejected');
      expect(second.state()).toBe('rejected');
      expect(firstError).toBeInstanceOf(EngineFailureError);
      expect((firstError as EngineFailureError).failure).toEqual(expected);
      expect((secondError as EngineFailureError).failure).toEqual(expected);
      expect(failures).toEqual([expected]);
      expect(client.generation).toBe(1);
      expect((await client.load(book(2), [])).status).toBe('loaded');
      expect(client.generation).toBe(2);
    },
  );
});

describe('generator self checks', () => {
  it('failureFor maps every fault kind and none maps to no failure', () => {
    expect(failureFor({ kind: 'none' })).toBeUndefined();
    expect(failureFor({ kind: 'error' })).toEqual({ kind: 'worker_error' });
    expect(failureFor({ kind: 'silent' })).toEqual({ kind: 'timeout', afterMs: 10000 });
    expect(failureFor({ kind: 'restoreDiffers' })).toEqual({ kind: 'fault', code: 'restore_exception' });
  });
});
