import { IMPORT_TIMEOUT_MS } from '../import/constraints';
import type { Finding } from '../model/findings';
import type { ImportRejection } from '../model/rejections';
import type { WorkbookModel } from '../model/workbook';
import { WORKER_FAULT_CODES } from '../worker/protocol';
import type { FaultCode, WorkerImportRejection } from '../worker/protocol';
import { Channel, RequestIds, systemTimer, wrapWorker } from './channel';
import type { Timer, WorkerLike } from './channel';

// The client of the Import_Worker (design Decision 2 and 10, "Import timeout (3.10)"). One worker
// per file, made when the bytes are in hand. The 30 000 ms timer starts at the post of the bytes
// and stops at the worker's answer. `import_timeout` is produced only here. A worker error,
// messageerror or fault is an `unreadable` rejection: it is not an engine failure and the caller
// keeps any loaded workbook (3.8). No worker or library error text is copied into the result.

export { IMPORT_TIMEOUT_MS };

// `unsupported`: this browser has no Web Workers. It is not a rejection of the file: the page shows
// the message that names Web Workers (13.5, PR #34 review round 1, blocking 1).
export type ImportResult =
  | { ok: true; model: WorkbookModel; notices: Finding[] }
  | { ok: false; rejection: ImportRejection }
  | { ok: false; unsupported: 'Web Workers' };

export interface ImportClientOptions {
  createWorker?: () => WorkerLike | undefined;
  timer?: Timer;
}

// Makes the worker, or answers undefined when this browser has no Web Workers.
export function createImportWorker(): WorkerLike | undefined {
  if (typeof Worker === 'undefined') return undefined;
  return wrapWorker(new Worker(new URL('../worker/import.worker.ts', import.meta.url), { type: 'module' }));
}

// An unreadable failure carries the code of the console record for a worker failure (design, Error
// Handling: `{ category: 'import', code }` for worker failures only). The code is a fault code or
// 'worker_error', never text from the worker.
export type ImportFailureCode = FaultCode | 'worker_error';
type ImportFailure = { kind: 'timeout' } | { kind: 'unreadable'; code: ImportFailureCode };

const UNREADABLE: ImportResult = { ok: false, rejection: { code: 'unreadable' } };
const TIMED_OUT: ImportResult = { ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } };

// A failure carried as a rejection of the channel's promise; the client turns it into a result.
class ImportFailureError extends Error {
  readonly failure: ImportFailure;
  constructor(failure: ImportFailure) {
    super(failure.kind);
    this.name = 'ImportFailureError';
    this.failure = failure;
  }
}

function isFault(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'fault';
}

// Only the code is read from a fault, and only when it is a known one. The category is not read:
// the import host answers a malformed message with a protocol fault, and the failure is still the
// Import_Worker's, so its record is an import record.
function faultFailure(data: unknown): ImportFailure {
  const fault = (data as { fault?: unknown }).fault;
  const code: unknown = typeof fault === 'object' && fault !== null ? (fault as { code?: unknown }).code : undefined;
  const known = (WORKER_FAULT_CODES as readonly unknown[]).includes(code);
  return { kind: 'unreadable', code: known ? (code as FaultCode) : 'unexpected_message' };
}

// Reading of the design: a worker answer with a numeric id that matches nothing is dropped, except
// a fault with id 0. Both hosts answer a malformed message with id 0. The client never sends one,
// so the worker is in an unknown state and the import is unreadable.
function unmatchedFailure(data: unknown): ImportFailure | undefined {
  if (!isFault(data)) return undefined;
  return (data as { id?: unknown }).id === 0 ? faultFailure(data) : undefined;
}

// The rejection a worker may send, rebuilt from its code so that no other field crosses (design,
// Decision 7). A code that only the page produces (`import_timeout`, the byte-stage codes,
// `multiple_files`) or an unknown one is not a rejection from the worker: the answer is unexpected
// (PR #34 review round 1, should fix 5).
function workerRejection(value: unknown): WorkerImportRejection | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  switch (record['code']) {
    case 'not_workbook':
    case 'unreadable':
    case 'password_protected':
    case 'empty':
      return { code: record['code'] };
    case 'bad_extension':
      return typeof record['received'] === 'string'
        ? { code: 'bad_extension', received: record['received'], accepted: ['.xlsx', '.xlsm'] }
        : undefined;
    case 'too_large':
      return typeof record['bytes'] === 'number' ? { code: 'too_large', bytes: record['bytes'], limitBytes: 10485760 } : undefined;
    default:
      return undefined;
  }
}

// A fault, or an answer that is neither `imported` nor a rejection the worker may send.
function answerFailure(data: unknown): ImportFailure | undefined {
  if (isFault(data)) return faultFailure(data);
  const record = data as Record<string, unknown>;
  if (record['type'] === 'imported') return undefined;
  if (record['type'] === 'import_rejected' && workerRejection(record['rejection']) !== undefined) return undefined;
  return { kind: 'unreadable', code: 'unexpected_message' };
}

const NO_HANDLERS = { message: (): void => undefined, error: (): void => undefined, messageerror: (): void => undefined };

export class ImportClient {
  private readonly createWorker: () => WorkerLike | undefined;
  private readonly timer: Timer;
  private readonly ids = new RequestIds();
  private readonly listeners = new Set<(code: ImportFailureCode) => void>();

  constructor(options: ImportClientOptions = {}) {
    this.createWorker = options.createWorker ?? createImportWorker;
    this.timer = options.timer ?? systemTimer;
  }

  // One call per Import_Worker failure (an error or messageerror event, a failed post or a fault
  // answer), with the code of its console record. A timeout is not reported here: the service logs
  // it from the rejection. The rejection stays `unreadable`; this only lets the page write its record.
  onWorkerFailure(listener: (code: ImportFailureCode) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  // Resolves with the model or a rejection. It never rejects. The bytes are transferred, so the
  // caller's buffer is detached after the call.
  async importBytes(bytes: ArrayBuffer, fileName: string): Promise<ImportResult> {
    let worker: WorkerLike | undefined;
    try {
      worker = this.createWorker();
    } catch {
      // A constructor that throws is a worker failure: it gets its record like the others (PR #34
      // review round 1, blocking 5). Its text is not read.
      for (const listener of [...this.listeners]) listener('worker_error');
      return UNREADABLE;
    }
    if (worker === undefined) return { ok: false, unsupported: 'Web Workers' };
    const live = worker;
    const channel = new Channel<ImportFailure>(live, {
      timer: this.timer,
      // A timer fires at its time, so it is set one millisecond past the limit: an answer at
      // 30 000 ms succeeds and one at 30 001 ms is a timeout (3.10, Property 32).
      timeoutMs: IMPORT_TIMEOUT_MS + 1,
      edge: { keptUpToMs: IMPORT_TIMEOUT_MS },
      ids: this.ids,
      failures: {
        error: { kind: 'unreadable', code: 'worker_error' },
        messageerror: { kind: 'unreadable', code: 'worker_error' },
        timeout: { kind: 'timeout' },
        send: { kind: 'unreadable', code: 'worker_error' },
      },
      failureOf: answerFailure,
      unmatchedFailureOf: unmatchedFailure,
      toError: (failure) => new ImportFailureError(failure),
      onFailure: (failure): void => {
        if (failure.kind === 'unreadable') for (const listener of [...this.listeners]) listener(failure.code);
        // The channel has already removed the listeners, so a late answer from the terminated
        // worker is dropped.
      },
    });
    try {
      const response = await channel.send((id) => ({ id, type: 'import', bytes, fileName }), [bytes]);
      return this.finish(live, channel, response);
    } catch (error) {
      if (error instanceof ImportFailureError && error.failure.kind === 'timeout') return TIMED_OUT;
      return UNREADABLE;
    }
  }

  // One worker per file: it is terminated once it has answered, and its listeners come off.
  private finish(worker: WorkerLike, channel: Channel<ImportFailure>, response: unknown): ImportResult {
    const record = response as Record<string, unknown>;
    let result: ImportResult = UNREADABLE;
    if (record['type'] === 'imported') {
      result = { ok: true, model: record['model'] as WorkbookModel, notices: record['notices'] as Finding[] };
    } else if (record['type'] === 'import_rejected') {
      const rejection = workerRejection(record['rejection']);
      if (rejection !== undefined) result = { ok: false, rejection };
    }
    if (!channel.closed) {
      try {
        worker.connect(NO_HANDLERS);
        worker.terminate();
      } catch {
        // A worker that cannot be terminated has already answered.
      }
    }
    return result;
  }
}
