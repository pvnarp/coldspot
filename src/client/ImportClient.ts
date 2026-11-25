import { IMPORT_TIMEOUT_MS } from '../import/constraints';
import type { Finding } from '../model/findings';
import type { ImportRejection } from '../model/rejections';
import type { WorkbookModel } from '../model/workbook';
import type { WorkerImportRejection } from '../worker/protocol';
import { Channel, RequestIds, systemTimer, wrapWorker } from './channel';
import type { Timer, WorkerLike } from './channel';

// The client of the Import_Worker (design Decision 2 and 10, "Import timeout (3.10)"). One worker
// per file, made when the bytes are in hand. The 30 000 ms timer starts at the post of the bytes
// and stops at the worker's answer. `import_timeout` is produced only here. A worker error,
// messageerror or fault is an `unreadable` rejection: it is not an engine failure and the caller
// keeps any loaded workbook (3.8). No worker or library error text is copied into the result.

export { IMPORT_TIMEOUT_MS };

export type ImportResult =
  | { ok: true; model: WorkbookModel; notices: Finding[] }
  | { ok: false; rejection: ImportRejection };

export interface ImportClientOptions {
  createWorker?: () => WorkerLike | undefined;
  timer?: Timer;
}

// Makes the worker, or answers undefined when this browser has no Web Workers.
export function createImportWorker(): WorkerLike | undefined {
  if (typeof Worker === 'undefined') return undefined;
  return wrapWorker(new Worker(new URL('../worker/import.worker.ts', import.meta.url), { type: 'module' }));
}

type ImportFailure = 'timeout' | 'unreadable';

const UNREADABLE: ImportResult = { ok: false, rejection: { code: 'unreadable' } };
const TIMED_OUT: ImportResult = { ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } };

// A failure carried as a rejection of the channel's promise; the client turns it into a result.
class ImportFailureError extends Error {
  readonly failure: ImportFailure;
  constructor(failure: ImportFailure) {
    super(failure);
    this.name = 'ImportFailureError';
    this.failure = failure;
  }
}

function isFault(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'fault';
}

// Reading of the design: a worker answer with a numeric id that matches nothing is dropped, except
// a fault with id 0. Both hosts answer a malformed message with id 0. The client never sends one,
// so the worker is in an unknown state and the import is unreadable.
function unmatchedFailure(data: unknown): ImportFailure | undefined {
  if (!isFault(data)) return undefined;
  return (data as { id?: unknown }).id === 0 ? 'unreadable' : undefined;
}

const NO_HANDLERS = { message: (): void => undefined, error: (): void => undefined, messageerror: (): void => undefined };

export class ImportClient {
  private readonly createWorker: () => WorkerLike | undefined;
  private readonly timer: Timer;
  private readonly ids = new RequestIds();

  constructor(options: ImportClientOptions = {}) {
    this.createWorker = options.createWorker ?? createImportWorker;
    this.timer = options.timer ?? systemTimer;
  }

  // Resolves with the model or a rejection. It never rejects. The bytes are transferred, so the
  // caller's buffer is detached after the call.
  async importBytes(bytes: ArrayBuffer, fileName: string): Promise<ImportResult> {
    let worker: WorkerLike | undefined;
    try {
      worker = this.createWorker();
    } catch {
      return UNREADABLE;
    }
    if (worker === undefined) return UNREADABLE;
    const live = worker;
    const channel = new Channel<ImportFailure>(live, {
      timer: this.timer,
      // A timer fires at its time, so it is set one millisecond past the limit: an answer at
      // 30 000 ms succeeds and one at 30 001 ms is a timeout (3.10, Property 32).
      timeoutMs: IMPORT_TIMEOUT_MS + 1,
      ids: this.ids,
      failures: { error: 'unreadable', messageerror: 'unreadable', timeout: 'timeout', send: 'unreadable' },
      failureOf: (data): ImportFailure | undefined => (isFault(data) ? 'unreadable' : undefined),
      unmatchedFailureOf: unmatchedFailure,
      toError: (failure) => new ImportFailureError(failure),
      onFailure: (): void => {
        // Listeners come off so a late answer from the terminated worker is dropped.
        try {
          live.connect(NO_HANDLERS);
        } catch {
          // Nothing more to detach.
        }
      },
    });
    try {
      const response = await channel.send((id) => ({ id, type: 'import', bytes, fileName }), [bytes]);
      return this.finish(live, channel, response);
    } catch (error) {
      if (error instanceof ImportFailureError && error.failure === 'timeout') return TIMED_OUT;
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
      result = { ok: false, rejection: record['rejection'] as WorkerImportRejection };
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
