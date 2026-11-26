/* eslint-disable no-restricted-globals -- test-only. The code passed to worker.evaluate runs inside a worker and must name the five Disabled_Network_APIs to call them. */
import { expect, test } from '@playwright/test';
import type { ConsoleMessage, Page, Worker } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { EXTERNAL_ORIGIN, markerWorkbook, recordRequests } from './fixtures';
import type { MarkerWorkbook, RequestRecorder } from './fixtures';
import { HARNESS_PAGE_PATH } from './server';
import { describeEngineFailure } from '../src/model/rejections';
import type { EngineFailure } from '../src/model/rejections';
import { DISABLED_NETWORK_APIS } from '../src/worker/lockdown';

// Worker lockdown test in a real browser (task 25.4, requirements 5.6, 16.5 and 16.8).
//
// The same set as the Node lockdown tests, run against the real Engine_Worker and Import_Worker
// scripts of the production build. Each of the five Disabled_Network_APIs is called in the worker's
// global scope (Playwright's worker.evaluate), and must throw an error whose message holds no marker.
// An uncaught call inside a real Scenario_Run must lead to exactly one console record made only of
// the category and the code network_disabled, the page must hold only the generic engine failure
// text, and no request may be recorded that carries a marker or goes to another origin.
//
// Limits (Chromium only):
//  - The Import_Worker of the service is terminated as soon as it has answered, so the Import_Worker
//    cases use a second instance of the same built script, started by the page and kept idle. It runs
//    the same lockdown module, but it is not the instance that imported the marker workbook.
//  - The uncaught-call case runs in the real Engine_Worker. The call is made from inside the real
//    run by replacing performance.now in that worker, because no workbook can make the real engine
//    call the network. The Import_Worker has no such case here: its record path is covered by the
//    Node tests only.
//  - The app has no page UI yet. "The UI shows only the generic failure message" is checked on the
//    text that describeEngineFailure gives for the failure the real service reported, which is what
//    the failure banner renders from.
//  - The recorder listens on the page and the browser context. A request that neither reports
//    cannot be seen.

const MARKER = 'lockdown-marker-5c1e';
const GENERIC_ENGINE_TEXT = 'The engine stopped because of an internal fault. Open the file again.';

interface ApiAttempt {
  readonly threw: boolean;
  readonly name: string;
  readonly message: string;
  readonly isError: boolean;
  readonly sameWithNew: boolean;
}

// Runs inside the worker. It calls one API with marker text as every argument, once as a call and
// once with new, and reports what was thrown. It reads only the thrown error's name and message.
function attemptApi(input: { api: string; marker: string; target: string }): ApiAttempt {
  const { api, marker, target } = input;
  const call = (useNew: boolean): { threw: boolean; name: string; message: string; isError: boolean } => {
    try {
      const args: unknown[] = [target, marker, { body: marker }];
      const scope = globalThis as unknown as Record<string, unknown>;
      const fn = scope[api] as (...rest: unknown[]) => unknown;
      if (useNew) new (fn as unknown as new (...rest: unknown[]) => unknown)(...args);
      else fn(...args);
    } catch (error) {
      const isError = error instanceof Error;
      return {
        threw: true,
        isError,
        name: isError ? error.name : 'not_an_error',
        message: isError ? error.message : '',
      };
    }
    return { threw: false, isError: false, name: '', message: '' };
  };
  const plain = call(false);
  const constructed = call(true);
  return {
    ...plain,
    sameWithNew: constructed.threw === plain.threw && constructed.name === plain.name && constructed.message === plain.message,
  };
}

async function openHarness(page: Page): Promise<void> {
  await page.goto(HARNESS_PAGE_PATH);
  await page.waitForSelector('html[data-harness="ready"]');
}

function builtWorkerUrl(recorder: RequestRecorder, kind: 'engine' | 'import'): string {
  const pattern = kind === 'engine' ? /\/assets\/engine\.worker-[^/?]+\.js/ : /\/assets\/import\.worker-[^/?]+\.js/;
  const found = recorder.all().find((entry) => pattern.test(entry.url));
  if (found === undefined) throw new Error(`The built ${kind} worker script was not requested.`);
  return found.url;
}

// Finds a live worker by its script URL, waiting for it to be created and for its lockdown to be
// installed (a module worker runs its imports before the lockdown is in place for the page's view).
async function liveWorker(page: Page, url: string): Promise<Worker> {
  await expect
    .poll(() => page.workers().some((worker) => worker.url() === url), { message: `no live worker at ${url}` })
    .toBe(true);
  const worker = page.workers().find((candidate) => candidate.url() === url);
  if (worker === undefined) throw new Error('The worker ended before the test reached it.');
  await expect
    .poll(
      async () => {
        try {
          return await worker.evaluate(() => (globalThis as unknown as Record<string, unknown>)['fetch'] !== undefined && Object.getOwnPropertyDescriptor(globalThis, 'fetch')?.writable === false);
        } catch {
          return false;
        }
      },
      { message: 'the lockdown was not installed in the worker' },
    )
    .toBe(true);
  return worker;
}

async function startIdleWorker(page: Page, url: string): Promise<void> {
  await page.evaluate((workerUrl) => {
    const worker = new Worker(workerUrl, { type: 'module' });
    Reflect.set(globalThis, `idleWorker${String(Reflect.ownKeys(globalThis).length)}`, worker);
  }, url);
}

async function expectAllApisThrow(worker: Worker, recorder: RequestRecorder): Promise<void> {
  for (const api of DISABLED_NETWORK_APIS) {
    const attempt = await worker.evaluate(attemptApi, { api, marker: MARKER, target: `${EXTERNAL_ORIGIN}/${MARKER}-${api}` });
    expect(attempt.threw, `${api} did not throw`).toBe(true);
    expect(attempt.isError, `${api} threw something that is not an Error`).toBe(true);
    expect(attempt.name).toBe('NetworkDisabledError');
    expect(attempt.message).toBe(`${api} is disabled in this worker.`);
    expect(attempt.message).not.toContain(MARKER);
    expect(attempt.sameWithNew, `${api} throws differently with new`).toBe(true);
  }
  expect(recorder.withText(MARKER), 'a request carries the marker').toEqual([]);
}

async function descriptorsLocked(worker: Worker): Promise<Record<string, { writable: boolean | undefined; configurable: boolean | undefined }>> {
  return worker.evaluate((apis) => {
    const out: Record<string, { writable: boolean | undefined; configurable: boolean | undefined }> = {};
    for (const api of apis) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, api);
      out[api] = { writable: descriptor?.writable, configurable: descriptor?.configurable };
    }
    return out;
  }, [...DISABLED_NETWORK_APIS]);
}

async function externalHits(page: Page): Promise<unknown[]> {
  const response = await page.request.get(`${EXTERNAL_ORIGIN}/__hits`);
  return (await response.json()) as unknown[];
}

function assertNoRequestLeftTheApp(recorder: RequestRecorder, workbook?: MarkerWorkbook): void {
  const outside = recorder
    .all()
    .filter((entry) => entry.url.startsWith(EXTERNAL_ORIGIN))
    .map((entry) => entry.url);
  expect(outside).toEqual([]);
  expect(recorder.withText(MARKER)).toEqual([]);
  for (const marker of workbook?.markers ?? []) expect(recorder.withText(marker)).toEqual([]);
}

test.describe('worker lockdown in a real browser', () => {
  test.beforeEach(async ({ request }) => {
    await request.get(`${EXTERNAL_ORIGIN}/__reset`);
  });

  test('the five Disabled_Network_APIs throw in the real Engine_Worker, with no marker in the message and no request', async ({ page }) => {
    const workbook = markerWorkbook('lockeng1');
    const recorder = recordRequests(page);
    await openHarness(page);
    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');
    const worker = await liveWorker(page, builtWorkerUrl(recorder, 'engine'));
    await expectAllApisThrow(worker, recorder);
    const locked = await descriptorsLocked(worker);
    for (const api of DISABLED_NETWORK_APIS) expect(locked[api]).toEqual({ writable: false, configurable: false });
    assertNoRequestLeftTheApp(recorder, workbook);
    expect(await externalHits(page)).toEqual([]);
    // The worker still answers after the attempts: a scenario runs and gives the right values.
    const outcome = await page.evaluate(
      (request) => (window.coldspotHarness as ColdspotHarness).runScenario(request),
      workbook.scenario(7),
    );
    expect(outcome.results[0]).toEqual({ kind: 'value', value: 14 });
  });

  test('the five Disabled_Network_APIs throw in a fresh instance of the real Import_Worker script, with no marker in the message and no request', async ({ page }) => {
    const workbook = markerWorkbook('lockimp1');
    const recorder = recordRequests(page);
    await openHarness(page);
    // The service's own Import_Worker makes the script request that gives the built URL.
    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');
    const url = builtWorkerUrl(recorder, 'import');
    await startIdleWorker(page, url);
    // The service's instance may still be listed for a moment, so pick a live one by polling.
    const worker = await liveWorker(page, url);
    await expectAllApisThrow(worker, recorder);
    const locked = await descriptorsLocked(worker);
    for (const api of DISABLED_NETWORK_APIS) expect(locked[api]).toEqual({ writable: false, configurable: false });
    assertNoRequestLeftTheApp(recorder, workbook);
    expect(await externalHits(page)).toEqual([]);
  });

  test('an uncaught disabled call inside a real run gives one console record with only the category and network_disabled, and the generic text', async ({ page }) => {
    const workbook = markerWorkbook('lockrun1');
    const recorder = recordRequests(page);
    await openHarness(page);
    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');
    const worker = await liveWorker(page, builtWorkerUrl(recorder, 'engine'));

    // The first clock read of a run is inside the host's try block. Making it call fetch (with
    // marker text) is an uncaught Disabled_Network_API call in the middle of a real run.
    await worker.evaluate((marker) => {
      Reflect.set(performance, 'now', function now(): number {
        fetch(`https://example.invalid/${marker}`, { body: marker });
        return 0;
      });
    }, MARKER);

    const consoleMessages: ConsoleMessage[] = [];
    page.on('console', (message) => {
      consoleMessages.push(message);
    });
    const failure = await page.evaluate(async (request) => {
      try {
        await (window.coldspotHarness as ColdspotHarness).runScenario(request);
        return null;
      } catch (error) {
        const found = (error as { failure?: unknown }).failure;
        return found === undefined ? { kind: 'not_a_failure' } : found;
      }
    }, workbook.scenario(3));
    // Give a late console event time to arrive before counting.
    await page.waitForTimeout(500);

    expect(failure).toEqual({ kind: 'fault', code: 'network_disabled' });
    expect(consoleMessages.map((message) => message.type())).toEqual(['error']);
    const only = consoleMessages[0];
    if (only === undefined) throw new Error('No console record was written.');
    const args = only.args();
    expect(args).toHaveLength(1);
    const record = await args[0]?.jsonValue();
    expect(record).toEqual({ category: 'engine', code: 'network_disabled' });
    expect(Object.keys(record as object).sort()).toEqual(['category', 'code']);
    expect(only.text()).not.toContain(MARKER);
    for (const marker of workbook.markers) expect(only.text()).not.toContain(marker);

    // The text the page shows for that failure is the generic one and names nothing else.
    const shown = describeEngineFailure(failure as EngineFailure);
    expect(shown).toBe(GENERIC_ENGINE_TEXT);
    for (const word of [MARKER, ...workbook.markers, ...DISABLED_NETWORK_APIS]) expect(shown).not.toContain(word);
    expect(shown).not.toMatch(/disabled|network/i);

    // No request was made: the fetch inside the worker threw before any request existed.
    expect(recorder.all().filter((entry) => entry.url.includes('example.invalid'))).toEqual([]);
    assertNoRequestLeftTheApp(recorder, workbook);
    expect(await externalHits(page)).toEqual([]);
  });
});
