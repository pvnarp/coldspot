import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ColdspotHarness } from '../e2e/harness';
import { APP_ORIGIN, markerWorkbook, recordRequests } from '../e2e/fixtures';
import type { RecordedRequest } from '../e2e/fixtures';
import { HARNESS_PAGE_PATH, HARNESS_PREFIX, shippedWorkers } from '../e2e/server';

// Rules request-observing test (task 28.1, requirements 17.2, 17.6 and 20.4).
//
// The marker workbook of spec 1 is opened through the harness's real service (Import_Worker, then
// Engine_Worker), the real App is mounted, and three rules whose parameters hold marker strings are
// added through the Rule_Editor: a valid Direction rule, a Direction rule that names a marked sheet
// and cell that do not exist (so it is Not_Run), and a Bounds rule over the marked sheet. The
// "Check rules" button is pressed and the Check runs with the real workers.
//
// The permitted set is exact and does not come from this run's own requests (PR #68 review round
// 1, blocking 1): the harness page, the scripts and stylesheets the built harness page names and
// their static imports, and the two worker scripts the shipped app entry in `dist/` names, derived
// from the files the way spec 1's `e2e/no-network.spec.ts` derives them. Every request from the
// page and from both workers must be a same-origin GET with no body to a URL in that set. Once the
// workbook is ready and both workers are loaded, adding the rules, the Check and a one second
// window after the last result make no request at all (blocking 1 and should fix 1).
//
// The Check must be real (blocking 2): the three statuses are Holds, Not run and Holds, in order,
// and the Engine_Worker received run requests after the click whose inputs name the marked sheet.
// The run requests are seen by a test-only wrapper of `Worker.prototype.postMessage`, added before
// the page loads, that keeps a JSON copy of each message and passes it on unchanged.
//
// No URL, header name, header value or body holds a marker. The rule parameters that are not
// markers (the cell addresses and the bounds) are searched for in every request after the workbook
// opened. One control checks that a marker in a request header is found, so an empty result can
// fail.
//
// Limits: Chromium only. The recorder listens on the page and the browser context, and a request
// that neither reports cannot be seen. The post-result window is one second; a request scheduled
// later than that is not observed. One marker workbook and three rules are covered, not every rule
// kind or every code path. Sample workbooks are not opened here. The cell addresses are short
// strings, so their search is limited to requests after the workbook opened, which the zero-request
// check already requires to be none.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, '..', 'dist');
// The harness output folder of e2e/server.ts, as spec 1's no-network test names it.
const HARNESS_OUT = join(HERE, '..', 'node_modules', '.cache', 'coldspot-e2e');
// How long requests are still recorded after the last rule result shows (should fix 1).
const AFTER_RESULT_WINDOW_MS = 1000;

// The harness-build paths the harness page needs to start: each module script and stylesheet the
// built harness.html names, and the static imports of those scripts, followed transitively. The same
// derivation as spec 1's `e2e/no-network.spec.ts`; that file is a spec file, so it is not imported.
function harnessBootstrapPaths(): string[] {
  const html = readFileSync(join(HARNESS_OUT, 'harness.html'), 'utf8');
  const queue = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((match) => match[1] ?? '');
  const found = new Set<string>();
  while (queue.length > 0) {
    const path = queue.shift() ?? '';
    if (!path.startsWith(HARNESS_PREFIX)) throw new Error(`The harness page loads ${path}, outside ${HARNESS_PREFIX}.`);
    if (/\.worker-[^/]+\.js$/.test(path)) throw new Error(`The harness page loads a worker copy, ${path}.`);
    if (found.has(path)) continue;
    found.add(path);
    if (!path.endsWith('.js')) continue;
    const code = readFileSync(join(HARNESS_OUT, path.slice(HARNESS_PREFIX.length)), 'utf8');
    for (const match of code.matchAll(/\b(?:import|from)\s*["'](\.{1,2}\/[^"']+\.js)["']/g)) {
      queue.push(new URL(match[1] ?? '', `http://h.invalid${path}`).pathname);
    }
  }
  return [...found];
}

function permittedUrls(workers: { engine: string; import: string }): Set<string> {
  const urls = new Set<string>([`${APP_ORIGIN}${HARNESS_PAGE_PATH}`, workers.engine, workers.import]);
  for (const path of harnessBootstrapPaths()) urls.add(`${APP_ORIGIN}${path}`);
  return urls;
}

function isPermitted(entry: RecordedRequest, permitted: ReadonlySet<string>): boolean {
  return (
    new URL(entry.url).origin === APP_ORIGIN && entry.method === 'GET' && entry.postData === null && permitted.has(entry.url)
  );
}

function carries(entry: RecordedRequest, text: string): boolean {
  return (
    entry.url.includes(text) ||
    (entry.postData ?? '').includes(text) ||
    Object.entries(entry.headers).some(([name, value]) => name.toLowerCase().includes(text.toLowerCase()) || value.includes(text))
  );
}

interface PostedMessage {
  readonly at: number;
  readonly data: unknown;
}

interface PostedLog {
  __rulesPosted?: PostedMessage[];
}

interface RunMessage {
  readonly type: 'run';
  readonly request: { readonly inputs: readonly { readonly sheet: string }[] };
}

function isRunMessage(data: unknown): data is RunMessage {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  const request = record['request'];
  return (
    record['type'] === 'run' &&
    typeof request === 'object' &&
    request !== null &&
    Array.isArray((request as Record<string, unknown>)['inputs'])
  );
}

async function fillByLabel(page: Page, label: string, value: string): Promise<void> {
  await page.getByRole('form', { name: 'New rule' }).getByLabel(label, { exact: true }).fill(value);
}

test.describe('rules check makes no network request', () => {
  test('adding rules with marker parameters and running a Check sends no marker and no unlisted request', async ({ page }) => {
    const workbook = markerWorkbook('rulesnonet1');
    const paths = shippedWorkers(DIST);
    const workers = { engine: `${APP_ORIGIN}${paths.engine}`, import: `${APP_ORIGIN}${paths.import}` };
    const permitted = permittedUrls(workers);

    // A JSON copy of every message posted to a worker, with its time (blocking 2).
    await page.addInitScript(() => {
      const posted: { at: number; data: unknown }[] = [];
      (window as unknown as { __rulesPosted: typeof posted }).__rulesPosted = posted;
      const original = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
        let copy: unknown;
        try {
          copy = JSON.parse(JSON.stringify(args[0])) as unknown;
        } catch {
          copy = null;
        }
        posted.push({ at: performance.now(), data: copy });
        (original as (...rest: unknown[]) => void).apply(this, args);
      } as typeof original;
    });

    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');

    await page.evaluate(() => {
      (window.coldspotHarness as ColdspotHarness).mountApp();
    });
    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');

    // Both workers are loaded now; nothing after this point may make a request (blocking 1).
    await recorder.settle();
    const openedUrls = recorder.all().map((entry) => entry.url);
    expect(openedUrls).toContain(workers.engine);
    expect(openedUrls).toContain(workers.import);
    const openedCount = openedUrls.length;

    // Rule 1: valid. Changing A1 from 0 to 10 changes A3 (A1 times 2), so Direction holds.
    await expect(page.getByRole('button', { name: 'Add rule' })).toBeEnabled();
    await fillByLabel(page, 'Input cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Input cell cell', 'A1');
    await fillByLabel(page, 'Input cell probe min', '0');
    await fillByLabel(page, 'Input cell probe max', '10');
    await fillByLabel(page, 'Input cell probe resolution', '1');
    await fillByLabel(page, 'Watched cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Watched cell cell', 'A3');
    await page.getByRole('button', { name: 'Add rule' }).click();
    await expect(page.locator('.rule-result')).toHaveCount(1);

    // Rule 2: parameters hold markers that name nothing in the workbook.
    await fillByLabel(page, 'Input cell sheet', `${workbook.marker}_NoSheet`);
    await fillByLabel(page, 'Input cell cell', `${workbook.marker}_X1`);
    await fillByLabel(page, 'Input cell probe min', '0');
    await fillByLabel(page, 'Input cell probe max', '10');
    await fillByLabel(page, 'Input cell probe resolution', '1');
    await fillByLabel(page, 'Watched cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Watched cell cell', `${workbook.marker}_Y1`);
    await page.getByRole('button', { name: 'Add rule' }).click();
    await expect(page.locator('.rule-result')).toHaveCount(2);

    // Rule 3: a Bounds rule over the marked sheet.
    await page.getByRole('form', { name: 'New rule' }).getByRole('combobox').first().selectOption('bounds');
    await fillByLabel(page, 'Watched cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Watched cell cell', 'A3');
    await fillByLabel(page, 'Lower value', '-1000');
    await fillByLabel(page, 'Upper value', '1000');
    await fillByLabel(page, 'Input 1 sheet', workbook.sheetName);
    await fillByLabel(page, 'Input 1 cells', 'A1');
    await fillByLabel(page, 'Input 1 probe min', '0');
    await fillByLabel(page, 'Input 1 probe max', '10');
    await fillByLabel(page, 'Input 1 probe resolution', '1');
    await page.getByRole('button', { name: 'Add rule' }).click();
    await expect(page.locator('.rule-result')).toHaveCount(3);

    const clickedAt = await page.evaluate(() => performance.now());
    await page.getByRole('button', { name: 'Check rules' }).click();
    // The Check is done when the button is back; the statuses are exact and in order (blocking 2).
    await expect(page.getByRole('button', { name: 'Check rules' })).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() => page.locator('.rule-result').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-status'))))
      .toEqual(['holds', 'notRun', 'holds']);

    // Keep recording for a window after the last result (should fix 1).
    await page.waitForTimeout(AFTER_RESULT_WINDOW_MS);
    await recorder.settle();
    const requests = recorder.all();
    expect(requests.filter((entry) => !entry.headersComplete).map((entry) => entry.url)).toEqual([]);

    // Every request is a same-origin bodyless GET to a permitted URL (blocking 1).
    expect(requests.filter((entry) => !isPermitted(entry, permitted)).map((entry) => `${entry.method} ${entry.url}`)).toEqual([]);
    // No request at all after the workbook opened: rules, Check and the window (blocking 1, should fix 1).
    const afterOpen = requests.slice(openedCount);
    expect(afterOpen.map((entry) => `${entry.method} ${entry.url}`)).toEqual([]);

    // The Engine_Worker ran scenarios after the click, on the marked sheet (blocking 2).
    const posted = await page.evaluate(() => (window as unknown as PostedLog).__rulesPosted ?? []);
    const runs = posted.filter((message) => message.at >= clickedAt && isRunMessage(message.data));
    const runsOnMarkedSheet = runs.filter(
      (message) => isRunMessage(message.data) && message.data.request.inputs.some((input) => input.sheet === workbook.sheetName),
    );
    expect(runsOnMarkedSheet.length, 'run requests on the marked sheet after the click').toBeGreaterThan(0);
    const engineRuns = await page.evaluate((after) => {
      const records = (window.coldspotHarness as ColdspotHarness).workerRequests;
      return records.filter((entry) => entry.worker === 'engine' && entry.type === 'run' && entry.postedAt >= after).map((entry) => entry.answerType);
    }, clickedAt);
    expect(engineRuns.length, 'engine run requests after the click').toBeGreaterThan(0);
    expect(engineRuns.every((answer) => answer === 'ran')).toBe(true);

    const markers = [...workbook.markers, `${workbook.marker}_NoSheet`, `${workbook.marker}_X1`, `${workbook.marker}_Y1`];
    for (const marker of markers) {
      expect(recorder.withText(marker), `a request carries the marker ${marker}`).toEqual([]);
      expect(recorder.withText(encodeURIComponent(marker)), `a request carries the encoded marker ${marker}`).toEqual([]);
    }
    // The rule parameters that are not markers, in any request after the workbook opened (blocking 1).
    for (const parameter of ['A1', 'A3', '-1000', '1000']) {
      expect(afterOpen.filter((entry) => carries(entry, parameter)).map((entry) => entry.url), `a request carries ${parameter}`).toEqual([]);
    }

    // Control: a marker that travels only in a header name is found by the same search.
    const nameText = `${workbook.marker}_H`;
    await page.setExtraHTTPHeaders({ [`x-${nameText}`]: '1' });
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`);
    await recorder.settle();
    expect(recorder.withText(nameText).map((entry) => entry.url)).toEqual([`${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`]);
  });
});
