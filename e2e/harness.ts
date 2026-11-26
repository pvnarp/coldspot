/* eslint-disable no-restricted-globals -- test-only harness. pageFetch is the page-side half of the CSP canary (task 25.2). */
// Entry of the test-only harness page. It exposes the real EngineClient and WorkbookService on
// `window.coldspotHarness`, so a browser test can open a workbook and run scenarios through the
// same code the app uses. It adds no spreadsheet logic.
//
// The clients start the worker scripts that the production app starts, the ones under `/assets/`
// in `dist/`, named by the server in a meta tag of this page. They never start the copies that the
// harness build makes of the workers under `/__e2e/assets/` (PR #61 review round 1, blocking 1).
// A test can hold the next Import_Worker's request or its termination, so it can reach that worker
// before it reads a file or after it answered. Holding changes only when the page side posts or
// terminates; the worker script is unchanged.

import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/app/App';
import { wrapWorker } from '../src/client/channel';
import type { WorkerHandlers, WorkerLike } from '../src/client/channel';
import { EngineClient } from '../src/client/EngineClient';
import { ImportClient } from '../src/client/ImportClient';
import { WorkbookService } from '../src/client/WorkbookService';
import type { WorkbookState } from '../src/client/workbookState';
import type { ScenarioOutcome, ScenarioRequest } from '../src/model/results';
import type { WorkbookModel } from '../src/model/workbook';

export interface HarnessViolation {
  readonly violatedDirective: string;
  readonly blockedURI: string;
}

export interface PageFetchResult {
  readonly ok: boolean;
  readonly detail: string;
  readonly violations: HarnessViolation[];
}

export interface ProbeResult {
  readonly ok?: boolean;
  readonly status?: number;
  readonly name?: string;
  readonly violations?: HarnessViolation[];
  readonly ready?: boolean;
}

export interface ShippedWorkerUrls {
  readonly engine: string;
  readonly import: string;
}

export interface ImportHold {
  /** Keeps the request to the worker on the page until `releaseImport`. */
  readonly post?: boolean;
  /** Keeps the worker alive after its client terminated it, until `releaseImport`. */
  readonly terminate?: boolean;
}

export type WorkerKind = 'engine' | 'import';

/** One request a client posted to a shipped worker, and the worker's answer with the same id. */
export interface WorkerRequest {
  readonly worker: WorkerKind;
  readonly id: number | null;
  readonly type: string | null;
  /** performance.now() just before the post. */
  readonly postedAt: number;
  /** How long the post call took on the page: the structured clone of the request. */
  readonly postMs: number;
  /** performance.now() when the answer with this request's id reached the page, or null. */
  answeredAt: number | null;
  /** The `type` of that answer, for example `imported`, `loaded`, `ran` or `fault`. */
  answerType: string | null;
}

/** A message a shipped worker sent to the page, as the client received it. */
export interface WorkerReply {
  readonly worker: WorkerKind;
  readonly data: unknown;
}

/** Times of `loadModelAndRunTimed`, measured on the page. */
export interface TimedRun {
  readonly outcome: ScenarioOutcome | null;
  /** The failure kind and code when the load or the run failed, or null. */
  readonly failure: unknown;
  /** The page side of posting the load: the structured clone of the model. */
  readonly loadPostMs: number | null;
  /** From the post of the load to its answer: the worker's copy of the model and the engine build. */
  readonly loadMs: number | null;
  /** From the post of the run to its answer. */
  readonly scenarioMs: number | null;
}

export interface ColdspotHarness {
  /** Absolute URLs of the shipped worker scripts that the clients start. */
  shippedWorkers: ShippedWorkerUrls;
  /**
   * Every request posted to a shipped worker, in order, with the time of the answer that carries
   * its id. For an import, post to `imported` is the span the ImportClient's 30 000 ms limit
   * covers: it holds neither reading the file on the page nor the engine load.
   */
  workerRequests: WorkerRequest[];
  /** Every message the shipped workers sent to the page, in order. */
  workerReplies: WorkerReply[];
  /** Holds the next Import_Worker that the service makes, as the options say. */
  holdNextImport: (hold: ImportHold) => void;
  /** Lets every held request and termination go. */
  releaseImport: () => void;
  /** Renders the real App, bound to the harness's service, into `#app-root`. */
  mountApp: () => void;
  /** Opens a file made of the given bytes through the real service (Import_Worker, then Engine_Worker). */
  openBytes: (fileName: string, bytes: number[]) => Promise<WorkbookState>;
  /** Runs one scenario on the workbook the service loaded. */
  runScenario: (request: ScenarioRequest) => Promise<ScenarioOutcome>;
  /** Loads a model straight into a fresh EngineClient and runs one scenario on it. */
  loadModelAndRun: (model: WorkbookModel, request: ScenarioRequest) => Promise<ScenarioOutcome>;
  /** The same, never throwing: the outcome or the failure, with the load and run times. */
  loadModelAndRunTimed: (model: WorkbookModel, request: ScenarioRequest) => Promise<TimedRun>;
  /** The page's own fetch of a URL, with the securitypolicyviolation events it raised. */
  pageFetch: (url: string) => Promise<PageFetchResult>;
  /** Starts the probe worker at the given script URL, sends it one URL to fetch, and returns its answer. */
  probeFetch: (workerUrl: string, target: string) => Promise<ProbeResult>;
  /** Every securitypolicyviolation event the page has seen. */
  violations: HarnessViolation[];
}

declare global {
  interface Window {
    coldspotHarness?: ColdspotHarness;
  }
}

const violations: HarnessViolation[] = [];
const waiting: (() => void)[] = [];
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push({ violatedDirective: event.violatedDirective, blockedURI: event.blockedURI });
  for (const wake of waiting.splice(0)) wake();
});

// The longest pageFetch waits for the violation event of a blocked fetch. It bounds a wait that
// ends on the event; no answer relies on it running out.
const VIOLATION_WAIT_MS = 5000;

// Resolves once a violation that names the target has been recorded since `before`, or when the
// bound runs out (PR #61 review round 1, should fix 3: one zero-delay timer could miss a violation
// event queued later than that task).
function violationFor(target: string, before: number): Promise<void> {
  const seen = (): boolean => violations.slice(before).some((entry) => entry.blockedURI === target);
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, VIOLATION_WAIT_MS);
    const check = (): void => {
      if (seen()) {
        clearTimeout(timer);
        resolve();
      } else {
        waiting.push(check);
      }
    };
    check();
  });
}

function readShippedWorkers(): ShippedWorkerUrls {
  const meta = document.querySelector('meta[name="coldspot-shipped-workers"]');
  const content = meta?.getAttribute('content');
  if (content === null || content === undefined) throw new Error('The harness page has no shipped worker names.');
  const parsed = JSON.parse(content) as { engine?: unknown; import?: unknown };
  if (typeof parsed.engine !== 'string' || typeof parsed.import !== 'string') throw new Error('The shipped worker names are malformed.');
  return { engine: new URL(parsed.engine, location.href).href, import: new URL(parsed.import, location.href).href };
}

const shippedWorkers = readShippedWorkers();

function shippedWorker(url: string): WorkerLike {
  return wrapWorker(new Worker(url, { type: 'module' }));
}

let nextHold: ImportHold | null = null;
const releases: (() => void)[] = [];

// A real Import_Worker whose posts or termination wait for `releaseImport`, as the hold says.
function heldWorker(inner: WorkerLike, hold: ImportHold): WorkerLike {
  let terminated = false;
  return {
    connect(handlers: WorkerHandlers): void {
      inner.connect(handlers);
    },
    postMessage(message: unknown, transfer?: Transferable[]): void {
      if (hold.post !== true) {
        inner.postMessage(message, transfer);
        return;
      }
      releases.push(() => {
        if (!terminated) inner.postMessage(message, transfer);
      });
    },
    terminate(): void {
      if (hold.terminate !== true) {
        terminated = true;
        inner.terminate();
        return;
      }
      releases.push(() => {
        terminated = true;
        inner.terminate();
      });
    },
  };
}

const workerRequests: WorkerRequest[] = [];
const workerReplies: WorkerReply[] = [];

function numberField(data: unknown, key: string): number | null {
  const value = typeof data === 'object' && data !== null ? (data as Record<string, unknown>)[key] : undefined;
  return typeof value === 'number' ? value : null;
}

function textField(data: unknown, key: string): string | null {
  const value = typeof data === 'object' && data !== null ? (data as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value : null;
}

// Notes each request and the answer that carries its id (PR #61 review round 2, blocking 4: an
// earlier message with another id or none does not stop the clock), and keeps every reply. It
// passes every call and event through unchanged.
function timedWorker(kind: WorkerKind, inner: WorkerLike): WorkerLike {
  const mine: WorkerRequest[] = [];
  return {
    connect(handlers: WorkerHandlers): void {
      inner.connect({
        message(data: unknown): void {
          const at = performance.now();
          workerReplies.push({ worker: kind, data });
          const id = numberField(data, 'id');
          const request = mine.find((entry) => entry.answeredAt === null && entry.id !== null && entry.id === id);
          if (request !== undefined) {
            request.answeredAt = at;
            request.answerType = textField(data, 'type');
          }
          handlers.message(data);
        },
        error(): void {
          handlers.error();
        },
        messageerror(): void {
          handlers.messageerror();
        },
      });
    },
    postMessage(message: unknown, transfer?: Transferable[]): void {
      const postedAt = performance.now();
      inner.postMessage(message, transfer);
      const entry: WorkerRequest = {
        worker: kind,
        id: numberField(message, 'id'),
        type: textField(message, 'type'),
        postedAt,
        postMs: performance.now() - postedAt,
        answeredAt: null,
        answerType: null,
      };
      mine.push(entry);
      workerRequests.push(entry);
    },
    terminate(): void {
      inner.terminate();
    },
  };
}

function createEngineWorker(): WorkerLike {
  return timedWorker('engine', shippedWorker(shippedWorkers.engine));
}

function createImportWorker(): WorkerLike {
  const worker = timedWorker('import', shippedWorker(shippedWorkers.import));
  const hold = nextHold;
  nextHold = null;
  return hold === null ? worker : heldWorker(worker, hold);
}

const service = new WorkbookService({
  engine: new EngineClient({ createWorker: createEngineWorker }),
  importer: new ImportClient({ createWorker: createImportWorker }),
  ownsEngine: true,
});

let mounted = false;
const keepService = (): WorkbookService => service;

function mountApp(): void {
  if (mounted) return;
  const container = document.getElementById('app-root');
  if (container === null) throw new Error('The harness page has no #app-root.');
  mounted = true;
  createRoot(container).render(createElement(App, { createService: keepService }));
}

async function openBytes(fileName: string, bytes: number[]): Promise<WorkbookState> {
  await service.open({ kind: 'files', files: [new File([new Uint8Array(bytes)], fileName)] });
  return service.state;
}

async function loadModelAndRun(model: WorkbookModel, request: ScenarioRequest): Promise<ScenarioOutcome> {
  const client = new EngineClient({ createWorker: createEngineWorker });
  try {
    await client.load(model, []);
    return await client.runScenario(request);
  } finally {
    client.close();
  }
}

function spanOf(entry: WorkerRequest | undefined): number | null {
  return entry === undefined || entry.answeredAt === null ? null : entry.answeredAt - entry.postedAt;
}

// A failure is reported by kind and code only, never by text.
function failureOf(error: unknown): unknown {
  const failure = (error as { failure?: unknown } | null)?.failure;
  return failure === undefined ? { kind: 'not_a_failure' } : failure;
}

async function loadModelAndRunTimed(model: WorkbookModel, request: ScenarioRequest): Promise<TimedRun> {
  const first = workerRequests.length;
  let outcome: ScenarioOutcome | null = null;
  let failure: unknown = null;
  try {
    outcome = await loadModelAndRun(model, request);
  } catch (error) {
    failure = failureOf(error);
  }
  const mine = workerRequests.slice(first).filter((entry) => entry.worker === 'engine');
  const load = mine.find((entry) => entry.type === 'load');
  const run = mine.find((entry) => entry.type === 'run');
  return { outcome, failure, loadPostMs: load?.postMs ?? null, loadMs: spanOf(load), scenarioMs: spanOf(run) };
}

async function pageFetch(url: string): Promise<PageFetchResult> {
  const before = violations.length;
  let ok = false;
  let detail: string;
  try {
    const response = await fetch(url);
    ok = true;
    detail = String(response.status);
  } catch (error) {
    detail = error instanceof Error ? error.name : 'unknown';
  }
  // A blocked fetch waits for its own violation event. A fetch that went through answers at once.
  if (!ok) await violationFor(url, before);
  return { ok, detail, violations: violations.slice(before) };
}

function probeFetch(workerUrl: string, target: string): Promise<ProbeResult> {
  return new Promise<ProbeResult>((resolve) => {
    const worker = new Worker(workerUrl, { type: 'module' });
    worker.onmessage = (event: MessageEvent<ProbeResult>): void => {
      if (event.data.ready === true) {
        worker.postMessage(target);
        return;
      }
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = (): void => {
      worker.terminate();
      resolve({ ok: false, name: 'worker_error' });
    };
  });
}

window.coldspotHarness = {
  shippedWorkers,
  workerRequests,
  workerReplies,
  holdNextImport: (hold) => {
    nextHold = hold;
  },
  releaseImport: () => {
    for (const release of releases.splice(0)) release();
  },
  mountApp,
  openBytes,
  runScenario: (request) => service.runScenario(request),
  loadModelAndRun,
  loadModelAndRunTimed,
  pageFetch,
  probeFetch,
  violations,
};
document.documentElement.dataset['harness'] = 'ready';
