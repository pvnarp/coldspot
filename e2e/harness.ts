/* eslint-disable no-restricted-globals -- test-only harness. pageFetch is the page-side half of the CSP canary (task 25.2). */
// Entry of the test-only harness page. It exposes the real EngineClient and WorkbookService on
// `window.coldspotHarness`, so a browser test can open a workbook and run scenarios through the
// same code the app uses. It adds no spreadsheet logic.

import { EngineClient } from '../src/client/EngineClient';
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

export interface ColdspotHarness {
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
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push({ violatedDirective: event.violatedDirective, blockedURI: event.blockedURI });
});

const service = new WorkbookService();

async function openBytes(fileName: string, bytes: number[]): Promise<WorkbookState> {
  await service.open({ kind: 'files', files: [new File([new Uint8Array(bytes)], fileName)] });
  return service.state;
}

async function loadModelAndRun(model: WorkbookModel, request: ScenarioRequest): Promise<ScenarioOutcome> {
  const client = new EngineClient();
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
  // A violation event is queued as a task, so wait one macrotask before reading the list.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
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
  openBytes,
  runScenario: (request) => service.runScenario(request),
  loadModelAndRun,
  pageFetch,
  probeFetch,
  violations,
};
document.documentElement.dataset['harness'] = 'ready';
