import { expect, test } from '@playwright/test';
import type { BrowserContext, Page, Request } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { APP_ORIGIN } from './fixtures';
import { HARNESS_PAGE_PATH, shippedWorkers } from './server';
import { buildZip } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';

// Sample request and responsiveness tests (task 25.5, requirements 2.3, 2.5, 3.15, 3.17, 5.2, 16.3).
//
// The tests drive the real app of the production build, served by e2e/server.ts.
//  1. Opening a sample sends exactly one request for the sample, to the full fixed URL (app origin,
//     manifest path, no query), with no cookie (credentials omitted) and no Referer header (no
//     referrer). The only other requests made during the selection are the two worker scripts that
//     the built app entry in dist/ names, each requested once per worker the page starts. A control request made with the browser's default fetch does carry the cookie and
//     the referrer, so the empty headers can fail.
//  2. A 404 for the manifest path shows the "fetching the sample" message, and a second selection
//     makes a new request from the beginning and loads the sample.
//  3. While the Engine_Worker loads a large workbook (Requirement 5.2), real key presses reach an
//     input on the page and are handled. The engine load phase is read from the messages the page
//     exchanges with the Engine_Worker: it starts when the page posts the `load` request and ends
//     when the page receives the answer with the same id.
//
// Limits (Chromium only):
//  - The 404 is made by Playwright's route handler, not by the server, so it shows how the app
//    reacts to a 404 response, not how the test server or Netlify serves a missing file.
//  - The fetch-abort path (the 15 second stop) is not run here. It needs a 15 second wait and is
//    covered by the Node tests only.
//  - The responsiveness test requires, as task 25.5 does, at least one key press handled after the
//    `load` request was posted and before its answer was received. It states no time threshold,
//    because none was measured. The timestamps show only that the request was outstanding when the
//    press was handled. They do not show that the press landed while the Engine_Worker was
//    computing: a press handled after the post but before the worker starts building counts, even
//    if the page then freezes for the whole build. The watch
//    wraps the page's Worker constructor with an init script, so it sees the messages but is not
//    the app's own code, and it reads the evaluation phase of Requirement 5.2 (running a rule) not
//    at all.
//  - Requests made by the workers reach Playwright's page request event in Chromium (checked on
//    2026-11-26 with the probe worker). The sample watcher also listens on the browser context, as
//    the probe control does, so a fetch from the Import_Worker or the Engine_Worker during a
//    selection is counted either way.
//  - The large workbook is built at test time and is invented test material.

const SAMPLE_PATH = '/samples/commission-basic.xlsx';
const SAMPLE_LABEL = 'Commission plan';
const FETCH_FAILED_TEXT = 'Stopped fetching the sample: the request failed. You can select the sample again.';
const COOKIE_NAME = 'coldspot_probe';

const SAMPLE_URL = `${APP_ORIGIN}${SAMPLE_PATH}`;
// The exact worker script URLs that the built app entry in dist/ names. PR #61 review round 2,
// should fix 3: a worker-shaped file name is no longer enough.
function shippedWorkerUrls(): { engine: string; import: string } {
  const paths = shippedWorkers();
  return { engine: `${APP_ORIGIN}${paths.engine}`, import: `${APP_ORIGIN}${paths.import}` };
}

interface SampleRequestRecord {
  readonly method: string;
  readonly path: string;
  readonly url: string;
  readonly headers: Record<string, string>;
}

interface RequestWatch {
  // Requests for anything under /samples/, with their full headers.
  readonly done: () => Promise<SampleRequestRecord[]>;
  // Every request the page or its workers made while watched, as `METHOD URL`.
  readonly all: () => readonly string[];
  // The script URL of every worker the page started while watched.
  readonly workers: () => readonly string[];
}

// Records every request the page and its workers make from now on. Requests under /samples/ keep
// their full URL and full headers (allHeaders includes cookie and referer, which Request.headers()
// leaves out). PR #61 review round 1, should fix 1: the full URL is kept, so a request to another
// origin or with a query string no longer matches on its path alone, and the other requests are
// kept too, so a second application fetch during the selection is seen.
//
// PR #61 review round 2, should fix 3: it listens on the context as well as the page, and counts a
// request seen by both once, so a worker-initiated request is counted whichever event reports it.
// It also records each worker the page starts.
function watchSampleRequests(page: Page, context: BrowserContext): RequestWatch {
  const pending: Promise<SampleRequestRecord>[] = [];
  const all: string[] = [];
  const started: string[] = [];
  const seen = new Set<Request>();
  page.on('worker', (worker) => {
    started.push(worker.url());
  });
  const record = (request: Request): void => {
    if (seen.has(request)) return;
    seen.add(request);
    const url = request.url();
    all.push(`${request.method()} ${url}`);
    const path = new URL(url).pathname;
    if (!path.startsWith('/samples/')) return;
    pending.push(
      request.allHeaders().then((headers) => ({ method: request.method(), path, url, headers })),
    );
  };
  page.on('request', record);
  context.on('request', record);
  return {
    done: (): Promise<SampleRequestRecord[]> => Promise.all(pending),
    all: (): readonly string[] => [...all],
    workers: (): readonly string[] => [...started],
  };
}

// Checks every request of a selection. PR #61 review round 1, should fix 1, and round 2, should
// fix 3: the sample goes to the full fixed URL `sampleCount` times, the page starts exactly one
// Import_Worker and one Engine_Worker from the two shipped worker URLs, and each shipped worker
// script is requested once for each worker started from it. Nothing else is requested.
function expectSelectionRequests(watcher: RequestWatch, sampleCount: number): void {
  const shipped = shippedWorkerUrls();
  const started = [...watcher.workers()].sort();
  expect(started).toEqual([shipped.engine, shipped.import].sort());
  const expected = [...Array.from({ length: sampleCount }, () => `GET ${SAMPLE_URL}`), ...started.map((url) => `GET ${url}`)].sort();
  expect([...watcher.all()].sort()).toEqual(expected);
}

function openSampleButton(page: Page): ReturnType<Page['getByRole']> {
  return page.getByRole('button', { name: SAMPLE_LABEL, exact: true });
}

// Task 17.1 (rule of task 6.4): the Workbook summary is retired. The end of a load is the Say_Screen,
// whose heading shows once a workbook with a Formula_Cell is loaded. The request, retry and
// responsiveness assertions are unchanged.
function summaryRegion(page: Page): ReturnType<Page['getByRole']> {
  return page.getByRole('heading', { name: 'Say what should hold' });
}

// Spec 1 Requirement 1.4 carries forward: the loaded workbook's file name shows above the Step 2 Screen.
function workbookName(page: Page): ReturnType<Page['locator']> {
  return page.locator('.workbook-name');
}
const SAMPLE_FILE_NAME = 'commission-basic.xlsx';

// Task 6.3, Requirement 2.6: the samples sit in the collapsed "Other sample sheets" disclosure on the Landing.
async function openSampleDisclosure(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
}

test.describe('sample request', () => {
  test('opening a sample sends one same-origin request to the fixed path with no cookie and no referrer', async ({ page, context }) => {
    await context.addCookies([{ name: COOKIE_NAME, value: 'present', url: APP_ORIGIN }]);
    await page.goto('/');
    await openSampleDisclosure(page);
    await expect(openSampleButton(page)).toBeEnabled();
    const watcher = watchSampleRequests(page, context);

    await openSampleButton(page).click();
    await expect(summaryRegion(page)).toBeVisible();
    await expect(workbookName(page)).toHaveText(SAMPLE_FILE_NAME);

    const requests = await watcher.done();
    expect(requests.map((entry) => `${entry.method} ${entry.path}`)).toEqual([`GET ${SAMPLE_PATH}`]);
    // PR #61 review round 1, should fix 1: the full URL, origin and query included, and no other
    // application request during the selection.
    expect(requests.map((entry) => `${entry.method} ${entry.url}`)).toEqual([`GET ${SAMPLE_URL}`]);
    expectSelectionRequests(watcher, 1);
    const [only] = requests;
    expect(only?.headers['cookie']).toBeUndefined();
    expect(only?.headers['referer']).toBeUndefined();
  });

  test('control: a default fetch of the same file carries the cookie and the referrer', async ({ page, context }) => {
    await context.addCookies([{ name: COOKIE_NAME, value: 'present', url: APP_ORIGIN }]);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    const watcher = watchSampleRequests(page, context);

    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${SAMPLE_PATH}`);

    const requests = await watcher.done();
    expect(requests.length).toBe(1);
    expect(requests[0]?.headers['cookie']).toContain(`${COOKIE_NAME}=present`);
    expect(requests[0]?.headers['referer']).toBeDefined();
  });

  test('a 404 for the sample shows the fetching message and a second selection fetches again from the beginning', async ({ page, context }) => {
    let calls = 0;
    await page.route(`**${SAMPLE_PATH}`, async (route) => {
      calls += 1;
      if (calls === 1) {
        await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
      } else {
        await route.continue();
      }
    });
    await page.goto('/');
    await openSampleDisclosure(page);
    await expect(openSampleButton(page)).toBeEnabled();
    const watcher = watchSampleRequests(page, context);

    await openSampleButton(page).click();
    // Task 7.1, Requirement 4.5 and 4.6: the failed fetch is a File_Problem (role alert) on the Landing. Its
    // paragraph is spec 1's text unchanged and then the fixed Suggested_Fix, not the old message banner.
    const banner = page.getByRole('alert');
    await expect(banner.locator('.file-problem-text')).toHaveText(`${FETCH_FAILED_TEXT} Check your connection and choose the sample again.`);
    await expect(banner).toContainText('fetching the sample');
    await expect(summaryRegion(page)).toHaveCount(0);
    await expect(workbookName(page)).toHaveCount(0);
    expect(calls).toBe(1);

    // The failed fetch leaves the button usable. The second selection makes a new request.
    await expect(openSampleButton(page)).toBeEnabled();
    await openSampleButton(page).click();
    await expect(summaryRegion(page)).toBeVisible();
    await expect(workbookName(page)).toHaveText(SAMPLE_FILE_NAME);
    await expect(banner).toHaveCount(0);
    expect(calls).toBe(2);

    const requests = await watcher.done();
    expect(requests.map((entry) => `${entry.method} ${entry.path}`)).toEqual([`GET ${SAMPLE_PATH}`, `GET ${SAMPLE_PATH}`]);
    // PR #61 review round 1, should fix 1: both requests go to the full fixed URL, and nothing else
    // but the worker scripts is requested across the two selections.
    expect(requests.map((entry) => `${entry.method} ${entry.url}`)).toEqual([`GET ${SAMPLE_URL}`, `GET ${SAMPLE_URL}`]);
    expectSelectionRequests(watcher, 2);
  });
});

// Rows of numbers and plain formulas. Each row holds three cells. The size is checked below so the
// file stays under the 10 MiB limit.
const LARGE_ROWS = 60_000;
const MAX_FILE_BYTES = 10_485_760;

function largeWorkbook(): Uint8Array {
  const rows: string[] = [];
  for (let row = 1; row <= LARGE_ROWS; row += 1) {
    rows.push(
      `<row r="${row}"><c r="A${row}"><v>${row}</v></c>` +
        `<c r="B${row}"><f>A${row}*2</f></c>` +
        `<c r="C${row}"><f>IF(A${row}&gt;5,B${row},A${row})</f></c></row>`,
    );
  }
  return buildZip(xlsxParts([{ name: 'Big', xml: worksheetXml(rows.join('')) }]));
}

interface InputRecord {
  readonly loading: boolean;
  readonly at: number;
  // True when the page had posted the Engine_Worker's `load` request and had not yet received its
  // answer when this event was handled.
  readonly engineLoading: boolean;
}

// The engine load phase as the page saw it: when the page posted the `load` request to the
// Engine_Worker, and when the answer with the same id reached the page. Times are performance.now().
interface EngineLoadWatch {
  sentAt?: number;
  answeredAt?: number;
  loadId?: number;
}

declare global {
  interface Window {
    probeInputLog?: InputRecord[];
    probeEngineLoad?: EngineLoadWatch;
  }
}

// Runs in the page before the app's script. Wraps the Worker constructor so that the `load` request
// to the Engine_Worker and its answer are timed. It only observes: every message is passed on
// unchanged. PR #61 review round 1, should fix 2.
function watchEngineLoad(): void {
  const watch: EngineLoadWatch = {};
  window.probeEngineLoad = watch;
  const Base = window.Worker;
  class WatchedWorker extends Base {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      if (!String(url).includes('engine.worker')) return;
      this.addEventListener('message', (event: MessageEvent<unknown>) => {
        const data = event.data as { id?: unknown } | null;
        if (watch.sentAt !== undefined && watch.answeredAt === undefined && data !== null && typeof data === 'object' && data.id === watch.loadId) {
          watch.answeredAt = performance.now();
        }
      });
      const send = this.postMessage.bind(this) as (message: unknown, transfer?: Transferable[]) => void;
      this.postMessage = (message: unknown, transfer?: Transferable[] | StructuredSerializeOptions): void => {
        const data = message as { id?: unknown; type?: unknown } | null;
        if (watch.sentAt === undefined && data !== null && typeof data === 'object' && data.type === 'load' && typeof data.id === 'number') {
          watch.loadId = data.id;
          watch.sentAt = performance.now();
        }
        if (transfer === undefined) send(message);
        else send(message, transfer as Transferable[]);
      };
    }
  }
  window.Worker = WatchedWorker;
}

test.describe('responsiveness', () => {
  test('input events are handled while a large workbook loads', async ({ page }) => {
    test.setTimeout(180_000);
    const bytes = largeWorkbook();
    expect(bytes.byteLength).toBeLessThan(MAX_FILE_BYTES);
    await page.addInitScript(watchEngineLoad);
    await page.goto('/');

    // A text input outside the app's own tree. Its listener records whether the load was still
    // running when the event was handled: the page's file input is disabled while a load runs and
    // the summary has not appeared.
    await page.evaluate(() => {
      const log: InputRecord[] = [];
      window.probeInputLog = log;
      const probe = document.createElement('input');
      probe.id = 'responsiveness-probe';
      probe.type = 'text';
      probe.addEventListener('input', () => {
        const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
        const summary = Array.from(document.querySelectorAll('h1')).find((h) => h.textContent === 'Say what should hold') ?? null;
        const engine = window.probeEngineLoad;
        log.push({
          loading: fileInput !== null && fileInput.disabled && summary === null,
          at: performance.now(),
          engineLoading: engine?.sentAt !== undefined && engine.answeredAt === undefined,
        });
      });
      document.body.appendChild(probe);
      probe.focus();
    });

    await page.locator('input[type="file"]').setInputFiles({
      name: 'big.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(bytes),
    });

    // Real key presses, sent one after another until the engine load is answered and the summary
    // appears. Each one must be handled by the page. PR #61 review round 1, should fix 2: the presses
    // run across the engine load phase, read from the page's own messages, not only until the
    // summary appears, so presses that land only in the import phase cannot satisfy the test.
    const summary = summaryRegion(page);
    const engineAnswered = (): Promise<boolean> => page.evaluate(() => window.probeEngineLoad?.answeredAt !== undefined);
    let presses = 0;
    do {
      await page.keyboard.press('a');
      presses += 1;
    } while (!((await engineAnswered()) && (await summary.isVisible())) && presses < 5000);
    await expect(summary).toBeVisible({ timeout: 120_000 });

    const log = await page.evaluate(() => window.probeInputLog ?? []);
    const engine = await page.evaluate(() => window.probeEngineLoad ?? {});
    const duringLoad = log.filter((entry) => entry.loading);
    const duringEngineLoad = log.filter(
      (entry) => entry.engineLoading && engine.sentAt !== undefined && engine.answeredAt !== undefined && entry.at > engine.sentAt && entry.at < engine.answeredAt,
    );
    const engineMs = engine.sentAt !== undefined && engine.answeredAt !== undefined ? (engine.answeredAt - engine.sentAt).toFixed(0) : 'unknown';
    test.info().annotations.push({
      type: 'measured',
      description: `${String(log.length)} input events handled, ${String(duringLoad.length)} while the load ran, ${String(duringEngineLoad.length)} during the engine load of ${engineMs} ms, file ${String(bytes.byteLength)} bytes`,
    });
    expect(duringLoad.length).toBeGreaterThanOrEqual(1);
    expect(engine.sentAt, 'the page never posted a load request to the Engine_Worker').toBeDefined();
    expect(engine.answeredAt, 'the Engine_Worker load was never answered').toBeDefined();
    // PR #61 review round 2, should fix 4: one handled event while the load request is outstanding,
    // as task 25.5 asks. Two presses could fail a correct load that ends between two presses.
    expect(duringEngineLoad.length, 'no key press was handled while the engine load request was outstanding').toBeGreaterThanOrEqual(1);
  });
});
