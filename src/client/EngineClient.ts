import { ScenarioRejectedError } from '../engine/validateRequest';
import type { Finding } from '../model/findings';
import { describeEngineFailure } from '../model/rejections';
import type { EngineFailure, ScenarioRejection } from '../model/rejections';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import type { LoadOutcome, PartialLoadMessage, WorkbookSummary } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import { WORKER_FAULT_CODES } from '../worker/protocol';
import type { EngineRequest, FaultCode } from '../worker/protocol';
import { Channel, RequestIds, systemTimer, wrapWorker } from './channel';
import type { Timer, WorkerLike } from './channel';

// The client of the Engine_Worker (design, Client and Decision 1). One request at a time, a 10 000
// ms timer per request, and one failure for every way the worker can break.

export const ENGINE_TIMEOUT_MS = 10_000;

export { ScenarioRejectedError };

// Rejection of a request that the worker could not answer. It carries the failure, and its message
// is the page text for it. No library or worker error text is ever copied into it.
export class EngineFailureError extends Error {
  readonly failure: EngineFailure;
  constructor(failure: EngineFailure) {
    super(describeEngineFailure(failure));
    this.name = 'EngineFailureError';
    this.failure = failure;
  }
}

export type EngineClientState = 'idle' | 'starting' | 'ready' | 'failed';

// Makes the worker, or answers undefined when this browser has no Web Workers (13.5).
export function createEngineWorker(): WorkerLike | undefined {
  if (typeof Worker === 'undefined') return undefined;
  return wrapWorker(new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module' }));
}

export interface EngineClientOptions {
  createWorker?: () => WorkerLike | undefined;
  timer?: Timer;
}

function isFaultCode(value: unknown): value is FaultCode {
  return typeof value === 'string' && (WORKER_FAULT_CODES as readonly string[]).includes(value);
}

// The failure that a fault answer stands for. Only the code is read; the category is not needed
// (the engine host and the import host differ in it, and both mean the same to the client). An
// answer whose fault has no known code is an unexpected message.
function faultFailure(data: unknown): EngineFailure | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const record = data as { type?: unknown; fault?: unknown };
  if (record.type !== 'fault') return undefined;
  const fault = record.fault;
  const code: unknown =
    typeof fault === 'object' && fault !== null ? (fault as { code?: unknown }).code : undefined;
  return { kind: 'fault', code: isFaultCode(code) ? code : 'unexpected_message' };
}

const UNEXPECTED: EngineFailure = { kind: 'fault', code: 'unexpected_message' };

// The answer types each request may get. Any other type, with the request's id, is an unexpected
// message, and it fails the channel before a queued request is posted (PR #34 review round 1,
// should fix 5).
const ANSWER_TYPES: Record<string, readonly string[]> = { load: ['loaded', 'partial'], run: ['ran', 'rejected'] };

function answerFailure(data: unknown, request: unknown): EngineFailure | undefined {
  const fault = faultFailure(data);
  if (fault !== undefined) return fault;
  const type = (data as { type?: unknown } | null)?.type;
  const asked = (request as { type?: unknown } | null)?.type;
  const allowed = typeof asked === 'string' ? ANSWER_TYPES[asked] : undefined;
  return allowed !== undefined && typeof type === 'string' && allowed.includes(type) ? undefined : UNEXPECTED;
}

export class EngineClient {
  private readonly createWorker: () => WorkerLike | undefined;
  private readonly timer: Timer;
  private readonly ids = new RequestIds();
  private readonly listeners = new Set<(failure: EngineFailure) => void>();
  private channel: Channel<EngineFailure> | undefined;
  private currentState: EngineClientState = 'idle';
  private currentGeneration = 0;

  constructor(options: EngineClientOptions = {}) {
    this.createWorker = options.createWorker ?? createEngineWorker;
    this.timer = options.timer ?? systemTimer;
  }

  // Increments each time a new worker is made. It is 0 before the first worker.
  get generation(): number {
    return this.currentGeneration;
  }

  get state(): EngineClientState {
    return this.currentState;
  }

  // One failure event per failure. The service listens and discards the workbook (design, Client).
  onFailure(listener: (failure: EngineFailure) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  // Stops the worker because its owner is done with it (the app unmounts): no failure is reported
  // and nothing is logged. A request still waiting is rejected. The next load starts a new worker,
  // as from `idle` (PR #37 review round 1, blocking 2). It does nothing while a service still
  // listens for failures, so no live service is left showing a workbook on a stopped worker, and
  // nothing after a failure, so only a load restarts the engine (PR #37 review round 2, should fix
  // 2 and 3).
  close(): void {
    const channel = this.channel;
    if (this.listeners.size > 0 || channel === undefined) return;
    this.channel = undefined;
    this.currentState = 'idle';
    channel.close(new EngineFailureError({ kind: 'worker_error' }));
  }

  async load(model: WorkbookModel, notices: Finding[]): Promise<LoadOutcome> {
    const response = await this.request((id): EngineRequest => ({ id, type: 'load', model, notices }));
    const record = response as Record<string, unknown>;
    if (record['type'] === 'loaded') {
      return {
        status: 'loaded',
        summary: record['summary'] as WorkbookSummary,
        findings: record['findings'] as Finding[],
      };
    }
    if (record['type'] === 'partial') {
      return { status: 'partial', partialLoad: record['partialLoad'] as PartialLoadMessage };
    }
    return this.unexpected();
  }

  async runScenario(request: ScenarioRequest): Promise<ScenarioOutcome> {
    // After a failure only the next load starts a new worker (design, Client state table: `failed`,
    // next `load`, new worker, generation + 1). A run before it has no workbook to run on, so it is
    // the no_workbook rejection and no worker is made (PR #34 review round 1, blocking 2).
    if (this.currentState === 'failed') throw new ScenarioRejectedError({ code: 'no_workbook' });
    const response = await this.request((id): EngineRequest => ({ id, type: 'run', request }));
    const record = response as Record<string, unknown>;
    if (record['type'] === 'ran') return record['outcome'] as ScenarioOutcome;
    if (record['type'] === 'rejected') throw new ScenarioRejectedError(record['rejection'] as ScenarioRejection);
    return this.unexpected();
  }

  // An answer of the wrong type for its request breaks the protocol: the worker is replaced. The
  // channel is already failed when this throws, so every other request is rejected too.
  private unexpected(): never {
    this.channel?.fail(UNEXPECTED);
    throw new EngineFailureError(UNEXPECTED);
  }

  private request(make: (id: number) => EngineRequest): Promise<unknown> {
    const started = this.ensureChannel();
    if ('failure' in started) return Promise.reject(new EngineFailureError(started.failure));
    const channel = started.channel;
    return channel.send(make).then((response) => {
      // The worker is ready once it has answered a request (design, Client state table: any
      // state, matching response, `ready`).
      if (this.channel === channel) this.currentState = 'ready';
      return response;
    });
  }

  // `idle` starts a worker for any request; `failed` starts one only for a load (`runScenario`
  // answers no_workbook before it gets here). The state is `starting` until the first answer. A
  // missing Worker is `unsupported_browser` (13.5); a constructor that throws is a worker error,
  // reported once like any other failure (PR #34 review round 1, blocking 5). Its text is not read.
  private ensureChannel(): { channel: Channel<EngineFailure> } | { failure: EngineFailure } {
    if (this.channel !== undefined && !this.channel.closed) return { channel: this.channel };
    this.currentState = 'starting';
    let worker: WorkerLike | undefined;
    let failure: EngineFailure | undefined;
    try {
      worker = this.createWorker();
      if (worker === undefined) failure = { kind: 'unsupported_browser', missing: 'Web Workers' };
    } catch {
      failure = { kind: 'worker_error' };
    }
    if (worker === undefined) {
      const reported = failure ?? { kind: 'worker_error' };
      this.channel = undefined;
      this.currentState = 'failed';
      this.report(reported);
      return { failure: reported };
    }
    this.currentGeneration += 1;
    const channel = new Channel<EngineFailure>(worker, {
      timer: this.timer,
      timeoutMs: ENGINE_TIMEOUT_MS,
      ids: this.ids,
      failures: {
        error: { kind: 'worker_error' },
        messageerror: { kind: 'worker_error' },
        timeout: { kind: 'timeout', afterMs: 10000 },
        send: { kind: 'worker_error' },
      },
      failureOf: answerFailure,
      // A fault that matches no request is a worker that read a message it could not use: both
      // hosts answer a malformed message with id 0. The client never sends one, so the worker is
      // in an unknown state and is replaced. Any other unmatched answer is dropped (design,
      // Client: "a response with an unknown id is dropped").
      unmatchedFailureOf: (data): EngineFailure | undefined => {
        const id = (data as { id?: unknown } | null)?.id;
        return id === 0 ? faultFailure(data) : undefined;
      },
      toError: (failure) => new EngineFailureError(failure),
      onFailure: (failure): void => {
        if (this.channel === channel) {
          this.channel = undefined;
          this.currentState = 'failed';
        }
        this.report(failure);
      },
    });
    this.channel = channel;
    return { channel };
  }

  private report(failure: EngineFailure): void {
    for (const listener of [...this.listeners]) listener(failure);
  }
}
