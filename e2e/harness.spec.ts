import { expect, test } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { APP_ORIGIN, EXTERNAL_ORIGIN, markerWorkbook, recordRequests } from './fixtures';
import { HARNESS_PAGE_PATH, PROBE_WORKER_PATH, parseHeadersFile, resolveFile } from './server';

// Checks of the harness of task 25.1 itself: the test server, the harness page, the probe worker,
// the marker workbook and the request recorder. They show the pieces work. They make none of the
// security claims of tasks 25.2 to 25.4. Chromium only.

test.describe('server helpers', () => {
  test('parseHeadersFile reads the /* rule and joins repeated names', () => {
    const headers = parseHeadersFile('/*\n  Content-Security-Policy: a\n  X-Test: one\n  x-test: two\n');
    expect(headers).toEqual({ 'content-security-policy': 'a', 'x-test': 'one, two' });
  });

  test('parseHeadersFile refuses a second rule, no rule and a header with no rule', () => {
    expect(() => parseHeadersFile('/*\n  A: b\n/assets/*\n  C: d\n')).toThrow();
    expect(() => parseHeadersFile('')).toThrow();
    expect(() => parseHeadersFile('  A: b\n')).toThrow();
  });

  test('resolveFile refuses a path that leaves the folder', () => {
    expect(resolveFile('/app/dist', '/../package.json')).toBeUndefined();
    expect(resolveFile('/app/dist', '/%2e%2e/package.json')).toBeUndefined();
    expect(resolveFile('/app/dist', '/%00')).toBeUndefined();
  });
});

test.describe('marker workbook', () => {
  test('every marker is unique per tag and present in the bytes and the model', () => {
    const one = markerWorkbook('aaaa1');
    const two = markerWorkbook('bbbb2');
    expect(one.markers.some((text) => two.markers.includes(text))).toBe(false);
    const model = JSON.stringify(one.model);
    const bytes = Buffer.from(one.bytes).toString('latin1');
    for (const text of [one.sheetName, one.definedName, one.textValue, one.literal]) {
      expect(model).toContain(text);
      // The package is a zip with stored entries, so the part text is readable in the bytes.
      expect(bytes).toContain(text);
    }
    expect(one.fileName).toContain(one.marker);
  });

  test('a tag with other characters is refused', () => {
    expect(() => markerWorkbook('a b')).toThrow();
    expect(() => markerWorkbook('ab')).toThrow();
  });
});

test.describe('harness page', () => {
  test('applies the built _headers policy to the page and to the probe worker, and leaves it off for nocsp', async ({ request }) => {
    const page = await request.get(`${APP_ORIGIN}${HARNESS_PAGE_PATH}`);
    const worker = await request.get(`${APP_ORIGIN}${PROBE_WORKER_PATH}`);
    const bare = await request.get(`${APP_ORIGIN}${PROBE_WORKER_PATH}?nocsp=1`);
    const index = await request.get(`${APP_ORIGIN}/`);
    expect(page.status()).toBe(200);
    expect(worker.status()).toBe(200);
    for (const response of [page, worker, index]) {
      expect(response.headers()['content-security-policy']).toContain("connect-src 'self'");
    }
    expect(bare.status()).toBe(200);
    expect(bare.headers()['content-security-policy']).toBeUndefined();
  });

  test('opens the marker workbook through the real service and runs a scenario', async ({ page }) => {
    const workbook = markerWorkbook('open01');
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');
    expect(state.current?.summary.fileName).toBe(workbook.fileName);
    expect(state.current?.summary.sheets.map((sheet) => sheet.name)).toEqual([workbook.sheetName]);
    const outcome = await page.evaluate(
      (request) => (window.coldspotHarness as ColdspotHarness).runScenario(request),
      workbook.scenario(7),
    );
    expect(outcome.results).toEqual([
      { kind: 'value', value: 14 },
      { kind: 'value', value: `${workbook.literal}7` },
    ]);
  });

  test('loads a model straight into a fresh EngineClient and runs a scenario', async ({ page }) => {
    const workbook = markerWorkbook('model1');
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    const outcome = await page.evaluate(
      ({ model, request }) => (window.coldspotHarness as ColdspotHarness).loadModelAndRun(model, request),
      { model: workbook.model, request: workbook.scenario(3) },
    );
    expect(outcome.results[0]).toEqual({ kind: 'value', value: 6 });
  });

  test('the probe worker starts, fetches a same-origin URL, and reports', async ({ page }) => {
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    const answer = await page.evaluate(
      ({ worker, target }) => (window.coldspotHarness as ColdspotHarness).probeFetch(worker, target),
      { worker: PROBE_WORKER_PATH, target: `${APP_ORIGIN}${HARNESS_PAGE_PATH}` },
    );
    expect(answer.ok).toBe(true);
    expect(answer.status).toBe(200);
    expect(answer.violations).toEqual([]);
  });
});

test.describe('external origin and recorder', () => {
  test('the external origin records a request, lists it, and resets', async ({ request, page }) => {
    await request.get(`${EXTERNAL_ORIGIN}/__reset`);
    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    // A request the page is allowed to make is not one to the external origin, so it must not be listed.
    expect(await (await request.get(`${EXTERNAL_ORIGIN}/__hits`)).json()).toEqual([]);
    await request.get(`${EXTERNAL_ORIGIN}/probe-marker-xyz`);
    const hits = (await (await request.get(`${EXTERNAL_ORIGIN}/__hits`)).json()) as { url: string }[];
    expect(hits.map((hit) => hit.url)).toEqual(['/probe-marker-xyz']);
    await request.get(`${EXTERNAL_ORIGIN}/__reset`);
    expect(await (await request.get(`${EXTERNAL_ORIGIN}/__hits`)).json()).toEqual([]);
    // The page's own load was recorded, each request once.
    await recorder.settle();
    const urls = recorder.all().map((entry) => entry.url);
    expect(urls).toContain(`${APP_ORIGIN}${HARNESS_PAGE_PATH}`);
    expect(new Set(urls).size).toBe(urls.length);
  });

  test('the recorder sees the requests of the page and of the Engine_Worker, and finds text in a URL', async ({ page }) => {
    const workbook = markerWorkbook('rec001');
    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    await page.evaluate(
      ({ model, request }) => (window.coldspotHarness as ColdspotHarness).loadModelAndRun(model, request),
      { model: workbook.model, request: workbook.scenario(1) },
    );
    await recorder.settle();
    const urls = recorder.all().map((entry) => entry.url);
    // The engine worker script was requested by the page, and no request left the app origin.
    expect(urls.some((url) => /\/assets\/engine\.worker-[^/]+\.js$/.test(url))).toBe(true);
    expect(urls.every((url) => url.startsWith(APP_ORIGIN))).toBe(true);
    expect(recorder.withText(workbook.marker)).toEqual([]);
    // A recorded request that does carry the text is found, so the empty result above means something.
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}/?q=${workbook.marker}`);
    await recorder.settle();
    expect(recorder.withText(workbook.marker).length).toBe(1);
    recorder.clear();
    expect(recorder.all()).toEqual([]);
  });

  test('after settle the recorder holds full headers, Cookie included, for page and worker requests', async ({ page }) => {
    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    await page.context().addCookies([{ name: 'coldspot_rec', value: 'cookie-text-rec002', url: APP_ORIGIN }]);
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${HARNESS_PAGE_PATH}?from=page`);
    const probe = await page.evaluate(
      ({ worker, target }) => (window.coldspotHarness as ColdspotHarness).probeFetch(worker, target),
      { worker: PROBE_WORKER_PATH, target: `${APP_ORIGIN}${HARNESS_PAGE_PATH}?from=worker` },
    );
    expect(probe.ok).toBe(true);
    await recorder.settle();
    const entries = recorder.all();
    expect(entries.every((entry) => entry.headersComplete)).toBe(true);
    // Every request made after the cookie was set carries it: the page's fetch, the probe worker's
    // script and the worker's own fetch. Only the full headers show it.
    expect(recorder.withText('cookie-text-rec002').map((entry) => entry.url).sort()).toEqual([
      `${APP_ORIGIN}${HARNESS_PAGE_PATH}?from=page`,
      `${APP_ORIGIN}${HARNESS_PAGE_PATH}?from=worker`,
      `${APP_ORIGIN}${PROBE_WORKER_PATH}`,
    ]);
    // A header name is searched too, without case, so text sent only as a name is found.
    await page.setExtraHTTPHeaders({ 'x-NameText-rec002': '1' });
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${HARNESS_PAGE_PATH}?from=name`);
    await recorder.settle();
    expect(recorder.withText('NameText-rec002').map((entry) => entry.url)).toEqual([`${APP_ORIGIN}${HARNESS_PAGE_PATH}?from=name`]);
  });
});
