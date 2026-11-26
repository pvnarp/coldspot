import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { APP_ORIGIN, EXTERNAL_ORIGIN, markerWorkbook, recordRequests } from './fixtures';
import type { RecordedRequest } from './fixtures';
import { HARNESS_PAGE_PATH, HARNESS_PREFIX, PROBE_WORKER_PATH } from './server';

// No-network-request test (task 25.3, requirements 16.1, 16.2, 16.7, 16.11 and 5.3).
//
// The marker workbook is opened through the real service (Import_Worker, then Engine_Worker) and
// several scenarios run. Every request from the page and from both workers must be a GET with no
// body to a URL in the exact set this run may load, and no URL, header or body may hold a marker.
//
// The permitted set is built from the files the test server serves: the harness page, each file
// the harness build wrote under `/__e2e/assets/`, and each built file under `/assets/`. A URL is
// permitted only when it equals one of them, query included, so a request for a file that does not
// exist, a query string on a real file, the page `/` or anything under `/samples/` fails. No sample
// is opened in this run, so no sample path is permitted.
//
// Headers are read with `allHeaders()` after the recorder settles, so Cookie is searched too.
// Two controls run after the checks: a request made inside the probe worker (which has no lockdown)
// must be recorded, and a cookie holding a marker must be found in a recorded request's headers.
//
// Limits: Chromium only. The recorder listens on the page and the browser context, and a request
// that neither reports cannot be seen. The worker control shows that a dedicated worker's fetch is
// reported; it does not show that every kind of request a worker can make is. The test covers one
// marker workbook and the scenarios below, not every code path.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST_ASSETS = join(HERE, '..', 'dist', 'assets');
// Mirrors the harness output folder in e2e/server.ts. The test below fails when the harness page is
// not there, so a change to that folder cannot leave this set silently empty.
const HARNESS_OUT = join(HERE, '..', 'node_modules', '.cache', 'coldspot-e2e');

function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

function permittedUrls(): Set<string> {
  const urls = new Set<string>([`${APP_ORIGIN}${HARNESS_PAGE_PATH}`]);
  for (const name of filesIn(join(HARNESS_OUT, 'assets'))) urls.add(`${APP_ORIGIN}${HARNESS_PREFIX}assets/${name}`);
  for (const name of filesIn(DIST_ASSETS)) urls.add(`${APP_ORIGIN}/assets/${name}`);
  return urls;
}

function isPermitted(entry: Pick<RecordedRequest, 'url' | 'method' | 'postData'>, permitted: ReadonlySet<string>): boolean {
  return entry.method === 'GET' && entry.postData === null && permitted.has(entry.url);
}

test.describe('no network requests', () => {
  test('the permitted set holds only exact served URLs and refuses near misses', () => {
    expect(existsSync(join(HARNESS_OUT, 'harness.html')), 'the harness build is where this test looks').toBe(true);
    const permitted = permittedUrls();
    const engine = [...permitted].find((url) => /\/assets\/engine\.worker-[^/]+\.js$/.test(url));
    expect(engine).toBeDefined();
    const get = (url: string): Pick<RecordedRequest, 'url' | 'method' | 'postData'> => ({ url, method: 'GET', postData: null });
    expect(isPermitted(get(`${APP_ORIGIN}${HARNESS_PAGE_PATH}`), permitted)).toBe(true);
    expect(isPermitted(get(engine ?? ''), permitted)).toBe(true);
    for (const url of [
      `${APP_ORIGIN}/assets/missing.js`,
      `${APP_ORIGIN}/samples/unlisted.xlsx?debug=1`,
      `${APP_ORIGIN}/samples/commission-basic.xlsx`,
      `${APP_ORIGIN}/`,
      `${APP_ORIGIN}${PROBE_WORKER_PATH}`,
      `${engine ?? ''}?debug=1`,
      `${EXTERNAL_ORIGIN}${HARNESS_PAGE_PATH}`,
    ]) {
      expect(isPermitted(get(url), permitted), url).toBe(false);
    }
    expect(isPermitted({ url: engine ?? '', method: 'POST', postData: null }, permitted)).toBe(false);
    expect(isPermitted({ url: engine ?? '', method: 'GET', postData: 'x' }, permitted)).toBe(false);
  });

  test('opening a workbook and running scenarios makes only permitted same-origin requests with no marker', async ({ page }) => {
    const workbook = markerWorkbook('nonet1');
    const permitted = permittedUrls();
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
    // Both workers started, so their script requests were made and are among the ones checked.
    const urls = requests.map((entry) => entry.url);
    expect(urls.some((url) => /\/assets\/engine\.worker-[^/]+\.js$/.test(url))).toBe(true);
    expect(urls.some((url) => /\/assets\/import\.worker-[^/]+\.js$/.test(url))).toBe(true);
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
  });
});
