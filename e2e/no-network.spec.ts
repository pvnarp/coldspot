import { expect, test } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { APP_ORIGIN, markerWorkbook, recordRequests } from './fixtures';
import type { RecordedRequest } from './fixtures';
import { HARNESS_PAGE_PATH, HARNESS_PREFIX } from './server';

// No-network-request test (task 25.3, requirements 16.1, 16.2, 16.7, 16.11 and 5.3).
//
// The marker workbook is opened through the real service (Import_Worker, then Engine_Worker) and
// several scenarios run. Every request from the page and from both workers must go to the app
// origin and to an allowed path, and no URL, header or body may hold a marker string.
//
// The allowed paths are the built files (`/assets/`, the page itself), the test-only harness files
// (`/__e2e/`, which only this suite serves) and the fixed sample path (`/samples/`). No sample is
// opened here, so a request under `/samples/` would be unexpected in this run, and the list keeps
// the path only because the product allows it.
//
// Limits: Chromium only. The recorder listens on the page and the browser context, and a request
// that neither reports cannot be seen. The test covers one marker workbook and the scenarios
// below, not every code path.

const ALLOWED_PATH_PREFIXES: readonly string[] = ['/assets/', '/samples/', HARNESS_PREFIX];

function isAllowed(entry: RecordedRequest): boolean {
  if (!entry.url.startsWith(`${APP_ORIGIN}/`)) return false;
  const path = new URL(entry.url).pathname;
  if (entry.method !== 'GET' || entry.postData !== null) return false;
  return path === '/' || ALLOWED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

test.describe('no network requests', () => {
  test('opening a workbook and running scenarios makes only allowed same-origin requests with no marker', async ({ page }) => {
    const workbook = markerWorkbook('nonet1');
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

    const requests = recorder.all();
    // Both workers started, so their script requests were made and are among the ones checked.
    const urls = requests.map((entry) => entry.url);
    expect(urls.some((url) => /\/assets\/engine\.worker-[^/]+\.js/.test(url))).toBe(true);
    expect(urls.some((url) => /\/assets\/import\.worker-[^/]+\.js/.test(url))).toBe(true);

    const rejected = requests.filter((entry) => !isAllowed(entry)).map((entry) => `${entry.method} ${entry.url}`);
    expect(rejected).toEqual([]);
    for (const marker of workbook.markers) {
      expect(recorder.withText(marker), `a request carries the marker ${marker}`).toEqual([]);
    }
    // The marker text is also absent after encoding, because a URL may carry it percent-encoded.
    expect(recorder.withText(encodeURIComponent(workbook.marker))).toEqual([]);

    // Control: a request that does carry the marker is found, so the empty results above can fail.
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}/?q=${workbook.marker}`);
    expect(recorder.withText(workbook.marker).length).toBe(1);
  });
});
