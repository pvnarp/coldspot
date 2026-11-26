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

export interface ImportTiming {
  /** performance.now() when the ImportClient posted the bytes to the Import_Worker. */
  readonly postedAt: number;
  /** performance.now() when the worker's first answer reached the page, or null before it. */
  answeredAt: number | null;
}

export interface ColdspotHarness {
  /** Absolute URLs of the shipped worker scripts that the clients start. */
  shippedWorkers: ShippedWorkerUrls;
  /**
   * One entry per Import_Worker request, in order: from the post of the bytes to the worker's
   * answer, the span the ImportClient's 30 000 ms limit covers. It holds neither reading the file
   * on the page nor the engine load.
   */
  importTimings: ImportTiming[];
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

const importTimings: ImportTiming[] = [];

// Notes when the bytes are handed to the real worker and when its first answer arrives. It passes
// every call and event through unchanged.
function timedWorker(inner: WorkerLike): WorkerLike {
  let timing: ImportTiming | null = null;
  return {
    connect(handlers: WorkerHandlers): void {
      inner.connect({
        message(data: unknown): void {
          if (timing !== null && timing.answeredAt === null) timing.answeredAt = performance.now();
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
      timing = { postedAt: performance.now(), answeredAt: null };
      importTimings.push(timing);
      inner.postMessage(message, transfer);
    },
    terminate(): void {
      inner.terminate();
    },
  };
}

function createImportWorker(): WorkerLike {
  const worker = timedWorker(shippedWorker(shippedWorkers.import));
  const hold = nextHold;
  nextHold = null;
  return hold === null ? worker : heldWorker(worker, hold);
}

const service = new WorkbookService({
  engine: new EngineClient({ createWorker: () => shippedWorker(shippedWorkers.engine) }),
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
  const client = new EngineClient({ createWorker: () => shippedWorker(shippedWorkers.engine) });
  try {
    await client.load(model, []);
    return await client.runScenario(request);
  } finally {
    client.close();
  }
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
  importTimings,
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
  pageFetch,
  probeFetch,
  violations,
};
document.documentElement.dataset['harness'] = 'ready';
