import { expect, test } from '@playwright/test';
import { APP_ORIGIN, EXTERNAL_ORIGIN, recordRequests } from '../e2e/fixtures';
import { HERO_SAMPLE_PATH, ICON_PATHS, allowedRequests, horizontalOverflow, overviewHeading, runSampleButton } from './helpers';

// Guided_Run and request tests (spec 3, task 24.1; requirements 5.1, 5.4, 5.9, 17.5, 20.3 and 20.4).
//
// Method: the production build served by e2e/server.ts, Chromium only, the default 1280 by 800 desktop
// viewport. The test opens the Landing, presses "Run the sample" and waits for the Overview. It then
// checks that the Overview shows one Ghost_Marker on the map (`svg.ghost-tile`) and that the page has
// no horizontal overflow (`scrollWidth <= clientWidth`).
//
// Requests: every request of the page and its workers is recorded from before the first navigation
// (fixtures.recordRequests, which listens on the page and the browser context). Each one must be a
// same-origin GET with no body to an allowed path. The allowed list is spec 1's list (the page, the
// scripts and stylesheets that dist/index.html names with their static imports, the two shipped worker
// scripts, and the sample request after a user action) plus `/fonts/*.woff2` and the four icon paths,
// matched by path only. The origin rule is not widened. Beyond the page's own files, the Guided_Run must
// send exactly one request, for the Hero_Sample at its fixed path with no query. Two controls show that
// the allow list refuses near misses (another origin, a query, a POST, a path outside the list).
//
// Limits: Chromium only. The recorder sees what the page and the browser context report; a request
// neither reports cannot be seen. `public/fonts/` and the icons did not exist when this was written,
// so no font or icon request is expected in the run and the list only permits them. The test checks one
// run of the Hero_Sample, not every sample.

test('the allow list refuses near misses', () => {
  const allowed = allowedRequests();
  const get = (url: string): { url: string; method: string; postData: string | null } => ({ url, method: 'GET', postData: null });
  expect(allowed.isPageFile(get(`${APP_ORIGIN}/`), APP_ORIGIN)).toBe(true);
  expect(allowed.isPageFile(get(`${APP_ORIGIN}/fonts/PlusJakartaSans.woff2`), APP_ORIGIN)).toBe(true);
  for (const icon of ICON_PATHS) expect(allowed.isPageFile(get(`${APP_ORIGIN}${icon}`), APP_ORIGIN), icon).toBe(true);
  for (const url of [
    `${EXTERNAL_ORIGIN}/`,
    `${EXTERNAL_ORIGIN}/fonts/a.woff2`,
    `${APP_ORIGIN}/?x=1`,
    `${APP_ORIGIN}/favicon.ico?x=1`,
    `${APP_ORIGIN}/fonts/a.woff2?x=1`,
    `${APP_ORIGIN}/fonts/sub/a.woff2`,
    `${APP_ORIGIN}/fonts/a.ttf`,
    `${APP_ORIGIN}/assets/missing.js`,
    `${APP_ORIGIN}${HERO_SAMPLE_PATH}`,
  ]) {
    expect(allowed.isPageFile(get(url), APP_ORIGIN), url).toBe(false);
  }
  expect(allowed.isPageFile({ url: `${APP_ORIGIN}/`, method: 'POST', postData: null }, APP_ORIGIN)).toBe(false);
  expect(allowed.isPageFile({ url: `${APP_ORIGIN}/`, method: 'GET', postData: 'x' }, APP_ORIGIN)).toBe(false);
});

test('the Guided_Run reaches the Overview with one ghost marker, no overflow and only the sample request', async ({ page }) => {
  test.setTimeout(150_000);
  const recorder = recordRequests(page);
  await page.goto('/');
  await expect(runSampleButton(page)).toBeVisible();

  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: 90_000 });

  // One Ghost_Marker on the map, and no horizontal overflow of the page.
  await expect(page.locator('svg.ghost-tile')).toHaveCount(1);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await recorder.settle();
  const requests = recorder.all();
  expect(requests.filter((entry) => !entry.headersComplete).map((entry) => entry.url)).toEqual([]);

  const allowed = allowedRequests();
  const sampleUrl = `${APP_ORIGIN}${HERO_SAMPLE_PATH}`;
  const isSample = (entry: { url: string; method: string; postData: string | null }): boolean =>
    entry.url === sampleUrl && entry.method === 'GET' && entry.postData === null;

  // Every request is a page file (by path, same origin, GET, no body) or the one sample request.
  const rejected = requests.filter((entry) => !allowed.isPageFile(entry, APP_ORIGIN) && !isSample(entry));
  expect(rejected.map((entry) => `${entry.method} ${entry.url}`)).toEqual([]);

  // Beyond the page's own files there is exactly one request: the Hero_Sample.
  const beyondPageFiles = requests.filter((entry) => !allowed.isPageFile(entry, APP_ORIGIN));
  expect(beyondPageFiles.map((entry) => `${entry.method} ${entry.url}`)).toEqual([`GET ${sampleUrl}`]);

  // Nothing went to another origin, and no request carries a query string.
  expect(requests.filter((entry) => new URL(entry.url).origin !== APP_ORIGIN).map((entry) => entry.url)).toEqual([]);
  expect(requests.filter((entry) => new URL(entry.url).search !== '').map((entry) => entry.url)).toEqual([]);
});
