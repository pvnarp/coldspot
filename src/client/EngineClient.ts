import { ScenarioRejectedError } from '../engine/validateRequest';
import type { Finding } from '../model/findings';
import { describeEngineFailure } from '../model/rejections';
import type { EngineFailure, ScenarioRejection } from '../model/rejections';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import type { LoadOutcome, PartialLoadMessage, WorkbookSummary } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import { FAULT_CODES } from '../worker/protocol';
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
  return typeof value === 'string' && (FAULT_CODES as readonly string[]).includes(value);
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
    const channel = this.ensureChannel();
    if (channel === undefined) return Promise.reject(new EngineFailureError({ kind: 'unsupported_browser', missing: 'Web Workers' }));
    return channel.send(make);
  }

  // `idle` and `failed` start a worker when a request arrives (a `run` after a failure reaches a
  // new worker with nothing loaded and gets the no_workbook rejection). It answers undefined when
  // there is no Worker, after reporting that failure.
  private ensureChannel(): Channel<EngineFailure> | undefined {
    if (this.channel !== undefined && !this.channel.closed) return this.channel;
    this.currentState = 'starting';
    const worker = this.createWorker();
    if (worker === undefined) {
      this.channel = undefined;
      this.currentState = 'failed';
      this.report({ kind: 'unsupported_browser', missing: 'Web Workers' });
      return undefined;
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
      failureOf: faultFailure,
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
    this.currentState = 'ready';
    return channel;
  }

  private report(failure: EngineFailure): void {
    for (const listener of [...this.listeners]) listener(failure);
  }
}
