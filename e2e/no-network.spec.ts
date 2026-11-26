import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { APP_ORIGIN, EXTERNAL_ORIGIN, markerWorkbook, recordRequests } from './fixtures';
import type { RecordedRequest } from './fixtures';
import { HARNESS_PAGE_PATH, HARNESS_PREFIX, PROBE_WORKER_PATH, shippedWorkers } from './server';

// No-network-request test (task 25.3, requirements 16.1, 16.2, 16.7, 16.11 and 5.3).
//
// The marker workbook is opened through the real service (Import_Worker, then Engine_Worker) and
// several scenarios run. Every request from the page and from both workers must be a GET with no
// body to a URL in the exact set this run may load, and no URL, header or body may hold a marker.
//
// The permitted set is exact: the harness page, the scripts the built harness page loads to start
// (its module scripts and their static imports, never a worker copy), and the two worker scripts
// that the shipped app entry in `dist/` names. A URL is permitted only when it equals one of them,
// query included, so a request for a file that does not exist, a query string on a real file, the
// page `/`, anything under `/samples/`, another file in `dist/assets/` or the harness build's own
// copy of a worker fails. No sample is opened in this run, so no sample path is permitted.
//
// Headers are read with `allHeaders()` after the recorder settles, so Cookie is searched too, and
// the search covers header names as well as values. Three controls run after the checks: a request
// made inside the probe worker (which has no lockdown) must be recorded, a cookie holding a marker
// must be found in a recorded request's headers, and a marker in a header name must be found.
//
// Limits: Chromium only. The recorder listens on the page and the browser context, and a request
// that neither reports cannot be seen. The worker control shows that a dedicated worker's fetch is
// reported; it does not show that every kind of request a worker can make is. The test covers one
// marker workbook and the scenarios below, not every code path.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, '..', 'dist');
// Mirrors the harness output folder in e2e/server.ts. The test below fails when the harness page is
// not there, so a change to that folder cannot leave this set silently empty.
const HARNESS_OUT = join(HERE, '..', 'node_modules', '.cache', 'coldspot-e2e');

// The harness-build paths the harness page needs to start: each module script and stylesheet the
// built harness.html names, and the static imports of those scripts, followed transitively. A
// worker copy among them is an error, because the page must start the shipped workers.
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

function shippedWorkerUrls(): { engine: string; import: string } {
  const paths = shippedWorkers(DIST);
  return { engine: `${APP_ORIGIN}${paths.engine}`, import: `${APP_ORIGIN}${paths.import}` };
}

function permittedUrls(): Set<string> {
  const urls = new Set<string>([`${APP_ORIGIN}${HARNESS_PAGE_PATH}`]);
  for (const path of harnessBootstrapPaths()) urls.add(`${APP_ORIGIN}${path}`);
  const workers = shippedWorkerUrls();
  urls.add(workers.engine);
  urls.add(workers.import);
  return urls;
}

function isPermitted(entry: Pick<RecordedRequest, 'url' | 'method' | 'postData'>, permitted: ReadonlySet<string>): boolean {
  return entry.method === 'GET' && entry.postData === null && permitted.has(entry.url);
}

test.describe('no network requests', () => {
  test('the permitted set holds only exact served URLs and refuses near misses', () => {
    expect(existsSync(join(HARNESS_OUT, 'harness.html')), 'the harness build is where this test looks').toBe(true);
    const permitted = permittedUrls();
    const workers = shippedWorkerUrls();
    const engine = workers.engine;
    const get = (url: string): Pick<RecordedRequest, 'url' | 'method' | 'postData'> => ({ url, method: 'GET', postData: null });
    expect(isPermitted(get(`${APP_ORIGIN}${HARNESS_PAGE_PATH}`), permitted)).toBe(true);
    expect(isPermitted(get(engine), permitted)).toBe(true);
    expect(isPermitted(get(workers.import), permitted)).toBe(true);
    const harnessCopy = `${APP_ORIGIN}${HARNESS_PREFIX}assets/${new URL(engine).pathname.slice('/assets/'.length)}`;
    expect(existsSync(join(HARNESS_OUT, 'assets', new URL(engine).pathname.slice('/assets/'.length))), 'the harness build holds a worker copy to refuse').toBe(true);
    const distEntry = /<script\b[^>]*\bsrc="([^"]+)"/.exec(readFileSync(join(DIST, 'index.html'), 'utf8'))?.[1] ?? '';
    expect(distEntry).toMatch(/^\/assets\//);
    for (const url of [
      harnessCopy,
      `${APP_ORIGIN}${distEntry}`,
      `${APP_ORIGIN}/assets/missing.js`,
      `${APP_ORIGIN}/samples/unlisted.xlsx?debug=1`,
      `${APP_ORIGIN}/samples/commission-basic.xlsx`,
      `${APP_ORIGIN}/`,
      `${APP_ORIGIN}${PROBE_WORKER_PATH}`,
      `${engine}?debug=1`,
      `${EXTERNAL_ORIGIN}${HARNESS_PAGE_PATH}`,
    ]) {
      expect(isPermitted(get(url), permitted), url).toBe(false);
    }
    expect(isPermitted({ url: engine, method: 'POST', postData: null }, permitted)).toBe(false);
    expect(isPermitted({ url: engine, method: 'GET', postData: 'x' }, permitted)).toBe(false);
  });

  test('opening a workbook and running scenarios makes only permitted same-origin requests with no marker', async ({ page }) => {
    const workbook = markerWorkbook('nonet1');
    const permitted = permittedUrls();
    const workers = shippedWorkerUrls();
    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');

    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');
    for (const value of [1, 2, 3, 40, -5]) {
      const outcome = await page.evaluate(
        (request) => (window.coldspotHarness as ColdspotHarness).runScenario(request),
        workbook.scenario(value),
      );
      expect(outcome.results).toEqual([
        { kind: 'value', value: value * 2 },
        { kind: 'value', value: `${workbook.literal}${String(value)}` },
      ]);
    }

    await recorder.settle();
    const requests = recorder.all();
    // Both shipped workers started, so their exact script URLs were requested and are among the
    // ones checked.
    const urls = requests.map((entry) => entry.url);
    expect(urls).toContain(workers.engine);
    expect(urls).toContain(workers.import);
    expect(requests.filter((entry) => !entry.headersComplete).map((entry) => entry.url)).toEqual([]);

    const rejected = requests.filter((entry) => !isPermitted(entry, permitted)).map((entry) => `${entry.method} ${entry.url}`);
    expect(rejected).toEqual([]);
    for (const marker of workbook.markers) {
      expect(recorder.withText(marker), `a request carries the marker ${marker}`).toEqual([]);
    }
    // The marker text is also absent after encoding, because a URL may carry it percent-encoded.
    expect(recorder.withText(encodeURIComponent(workbook.marker))).toEqual([]);

    // Control 1: a request made inside the probe worker is recorded. The page never asks for this
    // URL itself, so finding it shows the recorder sees a dedicated worker's own fetch.
    const workerText = `${workbook.marker}_W`;
    const probe = await page.evaluate(
      ({ worker, target }) => (window.coldspotHarness as ColdspotHarness).probeFetch(worker, target),
      { worker: PROBE_WORKER_PATH, target: `${APP_ORIGIN}${HARNESS_PAGE_PATH}?w=${workerText}` },
    );
    expect(probe.ok).toBe(true);
    await recorder.settle();
    expect(recorder.all().some((entry) => entry.url === `${APP_ORIGIN}${PROBE_WORKER_PATH}`)).toBe(true);
    expect(recorder.withText(workerText).map((entry) => entry.url)).toEqual([`${APP_ORIGIN}${HARNESS_PAGE_PATH}?w=${workerText}`]);

    // Control 2: a marker that travels only in the Cookie header is found, so the header search
    // above reads the full headers and its empty results can fail.
    const cookieText = `${workbook.marker}_C`;
    await page.context().addCookies([{ name: 'coldspot_probe', value: cookieText, url: APP_ORIGIN }]);
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${HARNESS_PAGE_PATH}`);
    await recorder.settle();
    const withCookie = recorder.withText(cookieText);
    expect(withCookie.length).toBe(1);
    expect(withCookie[0]?.url).not.toContain(cookieText);
    expect(withCookie[0]?.headers['cookie']).toContain(cookieText);

    // Control 3: a marker that travels only in a header name, with a plain value, is found.
    // Chromium sends header names in lower case, so the search compares names without case.
    const nameText = `${workbook.marker}_H`;
    await page.setExtraHTTPHeaders({ [`x-${nameText}`]: '1' });
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`);
    await recorder.settle();
    const withName = recorder.withText(nameText);
    expect(withName.map((entry) => entry.url)).toEqual([`${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`]);
    expect(Object.values(withName[0]?.headers ?? {}).some((value) => value.includes(nameText))).toBe(false);
  });
});
