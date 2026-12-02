/* eslint-disable no-restricted-globals -- test-only. The code passed to worker.evaluate runs inside a worker and must name the five Disabled_Network_APIs to call them. */
import { expect, test } from '@playwright/test';
import type { ConsoleMessage, Page, Worker } from '@playwright/test';
import type { ColdspotHarness, ImportHold, ShippedWorkerUrls } from './harness';
import { APP_ORIGIN, EXTERNAL_ORIGIN, markerWorkbook, recordRequests } from './fixtures';
import type { MarkerWorkbook, RequestRecorder } from './fixtures';
import { HARNESS_PAGE_PATH } from './server';
import { expectNoHarnessWorkerCopy, expectShipped, harnessWorkers } from './shipped';
import { DISABLED_NETWORK_APIS } from '../src/worker/lockdown';
import { SAMPLE_WORKBOOKS } from '../src/samples/manifest';

// Worker lockdown test in a real browser (task 25.4, requirements 5.6, 16.5 and 16.8; design,
// "Lockdown tests, one set for each worker").
//
// The set runs against the Engine_Worker and Import_Worker scripts shipped in `dist/`: the paths
// that the built app entry starts, which the server names to the harness page. Every case checks
// that the worker under test was made from that path and that no copy under `/__e2e/` was asked for
// (PR #61 review round 1, blocking 1). Each worker is picked by its creation event, registered
// before the action that makes it (should fix 3).
//
// For each worker:
//  (a) each of the five Disabled_Network_APIs throws in the worker's global scope, as a call and
//      with new, with the lockdown's own error;
//  (b) the message holds no marker: the worker has the marker workbook in hand (the Engine_Worker
//      loaded it; the Import_Worker imported it and is kept alive after its answer), and marker
//      text is every argument;
//  (c) a caught call writes nothing to the console. An uncaught call inside a request gives exactly
//      one console record, `{ category, code: 'network_disabled' }` with the worker's category, and
//      over the whole test the console holds only that record. The worker's own fault answer to
//      that request carries the same category, since the client reads only its code;
//  (d) the real App, mounted on the harness page and bound to the same service, shows only the
//      generic message, read from the rendered banner, which must be visible and appear once. A call at the worker's top level, outside
//      any request, is handled as any other worker error: one record with code worker_error and the
//      same message;
//  (e) no request is recorded for the call, and no request of any kind from just before the fault
//      is induced to the control. The call is a POST with a body to the app's own origin, a
//      request the policy would allow, so only the lockdown stops it. A control at the end shows
//      that the same request from the page is recorded.
//
// The console is read from the page listener, registered before the page loads. Console messages
// from dedicated workers reach that listener too, which a control checks. Waits for console events
// use a sentinel message sent through the same context and awaited, not a fixed delay.
//
// Limits (Chromium only):
//  - The uncaught call is made by replacing a global that the worker uses inside a request
//    (performance.now in the Engine_Worker, TextDecoder in the Import_Worker), because no workbook
//    can make the real code call the network. The top-level call is made from a timer.
//  - Holding the Import_Worker's request or termination changes only when the page posts or
//    terminates. The client and the worker script are the real ones.
//  - The App is the real component tree, but it runs in the harness page, not the app's own page.
//  - The recorder listens on the page and the browser context. A request that neither reports
//    cannot be seen.

const MARKER = 'lockdown-marker-5c1e';
const GENERIC_ENGINE_TEXT = 'The engine stopped because of an internal fault. Open the file again.';
const UNREADABLE_TEXT = 'The file could not be read.';
const SENTINEL = 'lockdown-sentinel-';
// A path the server does not serve, on the app's own origin. A request to it would be recorded and
// answered 404, so only the lockdown can explain its absence.
const PROBE_PATH = '/__lockdown-probe/';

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
      const args: unknown[] = [target, { method: 'POST', body: marker }, marker];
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

interface CapturedMessage {
  readonly type: string;
  readonly text: string;
  readonly worker: string | null;
  readonly args: Promise<unknown[]>;
}

interface ConsoleLog {
  readonly all: CapturedMessage[];
  /** Waits until a sentinel sent through the page and each given worker has arrived. */
  flush: (page: Page, workers?: readonly Worker[]) => Promise<void>;
  /** Every message that is not a sentinel, with its arguments as JSON values. */
  records: () => Promise<{ type: string; text: string; worker: string | null; args: unknown[] }[]>;
}

// Registered before the page loads, so nothing the page or a worker writes is missed.
function captureConsole(page: Page): ConsoleLog {
  const all: CapturedMessage[] = [];
  let next = 0;
  page.on('console', (message: ConsoleMessage) => {
    all.push({
      type: message.type(),
      text: message.text(),
      worker: message.worker()?.url() ?? null,
      args: Promise.all(message.args().map((arg) => arg.jsonValue() as Promise<unknown>)).catch(() => ['<unreadable>']),
    });
  });
  return {
    all,
    flush: async (target, workers = []): Promise<void> => {
      const tag = `${SENTINEL}${String(next)}`;
      next += 1;
      // eslint-disable-next-line no-console -- the sentinel is a console message by design.
      await target.evaluate((text) => console.debug(text), tag);
      for (const worker of workers) {
        // eslint-disable-next-line no-console -- the sentinel is a console message by design.
        await worker.evaluate((text) => console.debug(text), tag);
      }
      await expect.poll(() => all.filter((message) => message.text === tag).length, { message: 'a console sentinel did not arrive' }).toBe(1 + workers.length);
      await Promise.all(all.map((message) => message.args));
    },
    records: async () =>
      Promise.all(
        all
          .filter((message) => !message.text.startsWith(SENTINEL))
          .map(async (message) => ({ type: message.type, text: message.text, worker: message.worker, args: await message.args })),
      ),
  };
}

// The console holds exactly one record besides the sentinels: an error written by the page with
// one argument, the given object, and no marker anywhere in the console text.
async function expectOneRecord(log: ConsoleLog, record: { category: string; code: string }, workbook: MarkerWorkbook): Promise<void> {
  const records = await log.records();
  expect(records.map((entry) => ({ type: entry.type, worker: entry.worker, args: entry.args }))).toEqual([{ type: 'error', worker: null, args: [record] }]);
  expect(Object.keys(records[0]?.args[0] as object).sort()).toEqual(['category', 'code']);
  const text = log.all.map((message) => message.text).join('\n');
  for (const marker of [MARKER, ...workbook.markers]) expect(text).not.toContain(marker);
}

async function openHarness(page: Page): Promise<ShippedWorkerUrls> {
  await page.goto(HARNESS_PAGE_PATH);
  await page.waitForSelector('html[data-harness="ready"]');
  return harnessWorkers(page);
}

// The next worker made from the URL, by its creation event. Call it before the action that makes
// the worker.
function nextWorker(page: Page, url: string): Promise<Worker> {
  return page.waitForEvent('worker', { predicate: (worker) => worker.url() === url });
}

// Waits for the lockdown of the worker to be installed: a module worker runs its imports after the
// creation event.
async function lockedDown(worker: Worker): Promise<Worker> {
  await expect
    .poll(
      async () => {
        try {
          return await worker.evaluate(() => Object.getOwnPropertyDescriptor(globalThis, 'fetch')?.writable === false);
        } catch {
          return false;
        }
      },
      { message: 'the lockdown was not installed in the worker' },
    )
    .toBe(true);
  return worker;
}

async function expectAllApisThrow(worker: Worker, probeUrl: string): Promise<void> {
  for (const api of DISABLED_NETWORK_APIS) {
    const attempt = await worker.evaluate(attemptApi, { api, marker: MARKER, target: `${probeUrl}${MARKER}-${api}` });
    expect(attempt.threw, `${api} did not throw`).toBe(true);
    expect(attempt.isError, `${api} threw something that is not an Error`).toBe(true);
    expect(attempt.name).toBe('NetworkDisabledError');
    expect(attempt.message).toBe(`${api} is disabled in this worker.`);
    expect(attempt.message).not.toContain(MARKER);
    expect(attempt.sameWithNew, `${api} throws differently with new`).toBe(true);
  }
}

async function expectDescriptorsLocked(worker: Worker): Promise<void> {
  const locked = await worker.evaluate((apis) => {
    const out: Record<string, { writable: boolean | undefined; configurable: boolean | undefined }> = {};
    for (const api of apis) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, api);
      out[api] = { writable: descriptor?.writable, configurable: descriptor?.configurable };
    }
    return out;
  }, [...DISABLED_NETWORK_APIS]);
  for (const api of DISABLED_NETWORK_APIS) expect(locked[api]).toEqual({ writable: false, configurable: false });
}

async function externalHits(page: Page): Promise<unknown[]> {
  const response = await page.request.get(`${EXTERNAL_ORIGIN}/__hits`);
  return (await response.json()) as unknown[];
}

async function expectNoRequestForTheCall(page: Page, recorder: RequestRecorder, workbook: MarkerWorkbook): Promise<void> {
  await recorder.settle();
  expect(recorder.all().filter((entry) => entry.url.includes(PROBE_PATH)).map((entry) => `${entry.method} ${entry.url}`)).toEqual([]);
  expect(recorder.all().filter((entry) => !entry.url.startsWith(APP_ORIGIN)).map((entry) => entry.url)).toEqual([]);
  for (const marker of [MARKER, ...workbook.markers]) expect(recorder.withText(marker), `a request carries ${marker}`).toEqual([]);
  expect(await externalHits(page)).toEqual([]);
}

interface Mark {
  readonly requests: number;
  readonly workerRequests: number;
  readonly workerReplies: number;
}

// Where the recorder and the harness's worker logs stand just before a fault is induced (PR #61
// review round 2, blocking 3): every request after it must be explained, and there are none.
async function mark(page: Page, recorder: RequestRecorder): Promise<Mark> {
  await recorder.settle();
  const logs = await page.evaluate(() => {
    const harness = window.coldspotHarness as ColdspotHarness;
    return { workerRequests: harness.workerRequests.length, workerReplies: harness.workerReplies.length };
  });
  return { requests: recorder.all().length, ...logs };
}

// No request of any kind was made since the mark: not the call, and not another same-origin
// request made while the fault was handled.
async function expectNoRequestSince(recorder: RequestRecorder, since: Mark): Promise<void> {
  await recorder.settle();
  expect(recorder.all().slice(since.requests).map((entry) => `${entry.method} ${entry.url}`)).toEqual([]);
}

// The fault answers the worker itself sent since the mark, with the request each one answers
// (PR #61 review round 2, blocking 2: the client reads only the code, so the category is checked
// on the worker's own answer).
async function faultAnswersSince(page: Page, worker: 'engine' | 'import', since: Mark): Promise<{ requests: { id: number | null; type: string | null }[]; faults: unknown[] }> {
  return page.evaluate(
    ({ kind, from }) => {
      const harness = window.coldspotHarness as ColdspotHarness;
      return {
        requests: harness.workerRequests
          .slice(from.workerRequests)
          .filter((entry) => entry.worker === kind)
          .map((entry) => ({ id: entry.id, type: entry.type })),
        faults: harness.workerReplies
          .slice(from.workerReplies)
          .filter((reply) => reply.worker === kind && (reply.data as { type?: unknown } | null)?.type === 'fault')
          .map((reply) => reply.data),
      };
    },
    { kind: worker, from: since },
  );
}

// The same POST made by the page is recorded, so the empty result for the worker's call means
// something. Run last: the page logs the 404 to the console.
async function expectPageControlRecorded(page: Page, recorder: RequestRecorder, probeUrl: string): Promise<void> {
  const url = `${probeUrl}page-control`;
  const status = await page.evaluate(async (target) => (await fetch(target, { method: 'POST', body: 'page-control-body' })).status, url);
  expect(status).toBe(404);
  await recorder.settle();
  const seen = recorder.all().filter((entry) => entry.url === url);
  expect(seen.map((entry) => entry.method)).toEqual(['POST']);
  expect(seen[0]?.postData).toBe('page-control-body');
}

async function mountApp(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    (window.coldspotHarness as ColdspotHarness).mountApp();
  });
  await page.waitForSelector('#app-root main h1');
  return appLines(page);
}

async function appLines(page: Page): Promise<string[]> {
  const text = await page.locator('#app-root').innerText();
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

// Task 6.4, Requirement 2.1 and the task 6.4 bridge: the page after a file or engine failure is the
// File_Problem Screen, which stays the temporary bridge body (`LegacyBody`) until task 7.1. The
// Top_Band and the Footer_Credit are the same as before the open, so they come from the baseline.
// Only the middle of the page is the bridge's: the Drop_Zone, the full sample list from the manifest
// and the rules panel. Task 7.1 replaces this list with the File_Problem layout.
const BRIDGE_BODY_LINES: readonly string[] = [
  'Coldspot',
  'Drop an .xlsx or .xlsm file here, or choose one',
  'Choose a file',
  'Up to 10 MiB. One file at a time.',
  ...SAMPLE_WORKBOOKS.flatMap((sample) => [`${sample.label} Invented test material`, sample.description]),
  'Rules',
  'There are no rules to check.',
  'Kind',
  'Unchanged',
  'Direction',
  'Bounds',
  'Totals',
  'Watched cell',
  'Watched cell sheet Watched cell cell',
  'Input cell',
  'Input cell sheet Input cell cell',
  'Input cell probe min Input cell probe max Input cell probe resolution Add rule',
];
const TOP_BAND_LINE_COUNT = 5;

// The rendered app shows the expected banner and nothing else that was not there before the open:
// no marker, no API name, no fault code.
async function expectOnlyBanner(page: Page, baseline: string[], kind: 'engineFailure' | 'importRejection', text: string, workbook: MarkerWorkbook): Promise<void> {
  const banner = page.getByTestId('message-banner');
  await expect(banner).toHaveCount(1);
  await expect(banner).toHaveAttribute('data-kind', kind);
  await expect(banner).toHaveText(text);
  // Shown, not only present: a hidden banner keeps its text in the tree but not on the screen
  // (PR #61 review round 2, blocking 1). The visible text holds the message exactly once.
  await expect(banner).toBeVisible();
  const lines = await appLines(page);
  expect(lines.filter((line) => line === text)).toHaveLength(1);
  // Task 6.4, Requirement 2.1: the fixed text of the failure page is the bridge layout, not the Landing.
  const expected = [...baseline.slice(0, TOP_BAND_LINE_COUNT), ...BRIDGE_BODY_LINES, ...baseline.slice(-1)];
  expect(lines.filter((line) => line !== text)).toEqual(expected);
  const all = lines.join('\n');
  for (const word of [MARKER, ...workbook.markers, ...DISABLED_NETWORK_APIS, 'network_disabled', 'worker_error', 'NetworkDisabledError']) {
    expect(all).not.toContain(word);
  }
}

async function openWorkbook(page: Page, workbook: MarkerWorkbook): Promise<{ phase: string; rejection: unknown }> {
  return page.evaluate(
    async ({ name, bytes }) => {
      const state = await (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes);
      return { phase: state.phase, rejection: state.rejection };
    },
    { name: workbook.fileName, bytes: [...workbook.bytes] },
  );
}

async function holdNextImport(page: Page, hold: ImportHold): Promise<void> {
  await page.evaluate((options) => {
    (window.coldspotHarness as ColdspotHarness).holdNextImport(options);
  }, hold);
}

async function releaseImport(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window.coldspotHarness as ColdspotHarness).releaseImport();
  });
}

test.describe('worker lockdown in a real browser', () => {
  test.beforeEach(async ({ request }) => {
    await request.get(`${EXTERNAL_ORIGIN}/__reset`);
  });

  test('Engine_Worker: the five Disabled_Network_APIs throw with no marker, a caught call writes nothing to the console, and no request is made', async ({ page }) => {
    const workbook = markerWorkbook('lockeng1');
    const recorder = recordRequests(page);
    const log = captureConsole(page);
    const urls = await openHarness(page);
    expectShipped(urls);
    const probeUrl = `${APP_ORIGIN}${PROBE_PATH}`;

    const created = nextWorker(page, urls.engine);
    expect((await openWorkbook(page, workbook)).phase).toBe('ready');
    // The instance that loaded the marker workbook.
    const worker = await lockedDown(await created);
    const before = await mark(page, recorder);
    await expectAllApisThrow(worker, probeUrl);
    await expectDescriptorsLocked(worker);

    // The caught calls wrote nothing, and the load wrote nothing either. The worker's sentinel
    // arriving shows that this listener receives the worker's console messages.
    await log.flush(page, [worker]);
    expect(log.all.some((message) => message.text.startsWith(SENTINEL) && message.worker === urls.engine)).toBe(true);
    expect(await log.records()).toEqual([]);

    await expectNoRequestForTheCall(page, recorder, workbook);
    await expectNoRequestSince(recorder, before);
    // The recorder is settled.
    expectNoHarnessWorkerCopy(recorder);
    // The worker still answers after the attempts: a scenario runs and gives the right values.
    const outcome = await page.evaluate((request) => (window.coldspotHarness as ColdspotHarness).runScenario(request), workbook.scenario(7));
    expect(outcome.results[0]).toEqual({ kind: 'value', value: 14 });
    await expectPageControlRecorded(page, recorder, probeUrl);
  });

  test('Import_Worker: the five Disabled_Network_APIs throw in the instance that imported the marker workbook, with no marker, no console write and no request', async ({ page }) => {
    const workbook = markerWorkbook('lockimp1');
    const recorder = recordRequests(page);
    const log = captureConsole(page);
    const urls = await openHarness(page);
    expectShipped(urls);
    const probeUrl = `${APP_ORIGIN}${PROBE_PATH}`;

    // The service's own Import_Worker is kept alive after it answered, so the calls run in the
    // worker that handled the marker file name, sheet names and cell values.
    await holdNextImport(page, { terminate: true });
    const created = nextWorker(page, urls.import);
    expect((await openWorkbook(page, workbook)).phase).toBe('ready');
    const worker = await lockedDown(await created);
    const before = await mark(page, recorder);
    await expectAllApisThrow(worker, probeUrl);
    await expectDescriptorsLocked(worker);

    await log.flush(page, [worker]);
    expect(log.all.some((message) => message.text.startsWith(SENTINEL) && message.worker === urls.import)).toBe(true);
    expect(await log.records()).toEqual([]);

    const closed = worker.waitForEvent('close');
    await releaseImport(page);
    await closed;

    await expectNoRequestForTheCall(page, recorder, workbook);
    await expectNoRequestSince(recorder, before);
    // The recorder is settled.
    expectNoHarnessWorkerCopy(recorder);
    await expectPageControlRecorded(page, recorder, probeUrl);
  });

  test('Engine_Worker: an uncaught call inside a run gives one console record of engine and network_disabled, and the App shows only the generic message', async ({ page }) => {
    const workbook = markerWorkbook('lockrun1');
    const recorder = recordRequests(page);
    const log = captureConsole(page);
    const urls = await openHarness(page);
    expectShipped(urls);
    const probeUrl = `${APP_ORIGIN}${PROBE_PATH}`;
    const baseline = await mountApp(page);

    const created = nextWorker(page, urls.engine);
    expect((await openWorkbook(page, workbook)).phase).toBe('ready');
    const worker = await lockedDown(await created);

    // The first clock read of a run is inside the host's try block. Making it send a POST with
    // marker text is an uncaught Disabled_Network_API call in the middle of a real run.
    const before = await mark(page, recorder);
    await worker.evaluate(
      ({ marker, target }) => {
        Reflect.set(performance, 'now', function now(): number {
          void fetch(`${target}${marker}`, { method: 'POST', body: marker });
          return 0;
        });
      },
      { marker: MARKER, target: probeUrl },
    );
    const failure = await page.evaluate(async (request) => {
      try {
        await (window.coldspotHarness as ColdspotHarness).runScenario(request);
        return null;
      } catch (error) {
        const found = (error as { failure?: unknown }).failure;
        return found === undefined ? { kind: 'not_a_failure' } : found;
      }
    }, workbook.scenario(3));
    expect(failure).toEqual({ kind: 'fault', code: 'network_disabled' });

    await expectOnlyBanner(page, baseline, 'engineFailure', GENERIC_ENGINE_TEXT, workbook);
    await log.flush(page);
    await expectOneRecord(log, { category: 'engine', code: 'network_disabled' }, workbook);

    await expectNoRequestForTheCall(page, recorder, workbook);
    await expectNoRequestSince(recorder, before);
    // The Engine_Worker itself answered the run with an engine fault.
    const answers = await faultAnswersSince(page, 'engine', before);
    const runRequest = answers.requests.find((entry) => entry.type === 'run');
    expect(runRequest?.id).toEqual(expect.any(Number));
    expect(answers.faults).toEqual([{ id: runRequest?.id, type: 'fault', fault: { category: 'engine', code: 'network_disabled' } }]);
    // The recorder is settled.
    expectNoHarnessWorkerCopy(recorder);
    await expectPageControlRecorded(page, recorder, probeUrl);
  });

  test('Engine_Worker: an uncaught call at the top level, outside any request, is a worker error with one record and the same generic message', async ({ page }) => {
    const workbook = markerWorkbook('locktop1');
    const recorder = recordRequests(page);
    const log = captureConsole(page);
    const urls = await openHarness(page);
    expectShipped(urls);
    const probeUrl = `${APP_ORIGIN}${PROBE_PATH}`;
    const baseline = await mountApp(page);

    const created = nextWorker(page, urls.engine);
    expect((await openWorkbook(page, workbook)).phase).toBe('ready');
    const worker = await lockedDown(await created);
    const closed = worker.waitForEvent('close');
    const before = await mark(page, recorder);
    await worker.evaluate(
      ({ marker, target }) => {
        setTimeout(() => {
          void fetch(`${target}${marker}`, { method: 'POST', body: marker });
        }, 0);
      },
      { marker: MARKER, target: probeUrl },
    );

    await expectOnlyBanner(page, baseline, 'engineFailure', GENERIC_ENGINE_TEXT, workbook);
    // The client terminated the worker after its error.
    await closed;
    await log.flush(page);
    await expectOneRecord(log, { category: 'engine', code: 'worker_error' }, workbook);

    await expectNoRequestForTheCall(page, recorder, workbook);
    await expectNoRequestSince(recorder, before);
    // A top-level error is not an answer: the worker sent no fault.
    expect((await faultAnswersSince(page, 'engine', before)).faults).toEqual([]);
    // The recorder is settled.
    expectNoHarnessWorkerCopy(recorder);
    await expectPageControlRecorded(page, recorder, probeUrl);
  });

  test('Import_Worker: an uncaught call inside the import gives one console record of import and network_disabled, and the App shows only the unreadable message', async ({ page }) => {
    const workbook = markerWorkbook('lockimpr');
    const recorder = recordRequests(page);
    const log = captureConsole(page);
    const urls = await openHarness(page);
    expectShipped(urls);
    const probeUrl = `${APP_ORIGIN}${PROBE_PATH}`;
    const baseline = await mountApp(page);

    // The bytes wait on the page until the worker's TextDecoder, which the zip directory scan makes
    // inside the import, sends a POST with marker text.
    await holdNextImport(page, { post: true });
    const created = nextWorker(page, urls.import);
    const opened = openWorkbook(page, workbook);
    const worker = await lockedDown(await created);
    const before = await mark(page, recorder);
    await worker.evaluate(
      ({ marker, target }) => {
        const Original = globalThis.TextDecoder;
        Reflect.set(globalThis, 'TextDecoder', function TextDecoder(...args: ConstructorParameters<typeof Original>): InstanceType<typeof Original> {
          void fetch(`${target}${marker}`, { method: 'POST', body: marker });
          return new Original(...args);
        });
      },
      { marker: MARKER, target: probeUrl },
    );
    await releaseImport(page);
    const state = await opened;
    expect(state).toEqual({ phase: 'empty', rejection: { code: 'unreadable' } });

    await expectOnlyBanner(page, baseline, 'importRejection', UNREADABLE_TEXT, workbook);
    await log.flush(page);
    await expectOneRecord(log, { category: 'import', code: 'network_disabled' }, workbook);

    await expectNoRequestForTheCall(page, recorder, workbook);
    await expectNoRequestSince(recorder, before);
    // The Import_Worker itself answered the import with an import fault.
    const answers = await faultAnswersSince(page, 'import', before);
    const importRequest = answers.requests.find((entry) => entry.type === 'import');
    expect(importRequest?.id).toEqual(expect.any(Number));
    expect(answers.faults).toEqual([{ id: importRequest?.id, type: 'fault', fault: { category: 'import', code: 'network_disabled' } }]);
    // The recorder is settled.
    expectNoHarnessWorkerCopy(recorder);
    await expectPageControlRecorded(page, recorder, probeUrl);
  });

  test('Import_Worker: an uncaught call at the top level, outside any request, is a worker error with one record and the same unreadable message', async ({ page }) => {
    const workbook = markerWorkbook('lockimpt');
    const recorder = recordRequests(page);
    const log = captureConsole(page);
    const urls = await openHarness(page);
    expectShipped(urls);
    const probeUrl = `${APP_ORIGIN}${PROBE_PATH}`;
    const baseline = await mountApp(page);

    // The bytes are held on the page, so the worker has no request when its timer makes the call.
    await holdNextImport(page, { post: true });
    const created = nextWorker(page, urls.import);
    const opened = openWorkbook(page, workbook);
    const worker = await lockedDown(await created);
    const before = await mark(page, recorder);
    await worker.evaluate(
      ({ marker, target }) => {
        setTimeout(() => {
          void fetch(`${target}${marker}`, { method: 'POST', body: marker });
        }, 0);
      },
      { marker: MARKER, target: probeUrl },
    );
    const state = await opened;
    expect(state).toEqual({ phase: 'empty', rejection: { code: 'unreadable' } });
    // The held request goes nowhere: the client already terminated the worker.
    await releaseImport(page);

    await expectOnlyBanner(page, baseline, 'importRejection', UNREADABLE_TEXT, workbook);
    await log.flush(page);
    await expectOneRecord(log, { category: 'import', code: 'worker_error' }, workbook);

    await expectNoRequestForTheCall(page, recorder, workbook);
    await expectNoRequestSince(recorder, before);
    // A top-level error is not an answer: the worker sent no fault.
    expect((await faultAnswersSince(page, 'import', before)).faults).toEqual([]);
    // The recorder is settled.
    expectNoHarnessWorkerCopy(recorder);
    await expectPageControlRecorded(page, recorder, probeUrl);
  });
});
