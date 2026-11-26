import { expect, test } from '@playwright/test';
import type { Page, Request } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { APP_ORIGIN } from './fixtures';
import { HARNESS_PAGE_PATH } from './server';
import { buildZip } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';

// Sample request and responsiveness tests (task 25.5, requirements 2.3, 2.5, 3.15, 3.17, 5.2, 16.3).
//
// The tests drive the real app of the production build, served by e2e/server.ts.
//  1. Opening a sample sends exactly one request under /samples/, to the fixed manifest path, with
//     no cookie (credentials omitted) and no Referer header (no referrer). A control request made
//     with the browser's default fetch does carry both, so the empty headers can fail.
//  2. A 404 for the manifest path shows the "fetching the sample" message, and a second selection
//     makes a new request from the beginning and loads the sample.
//  3. While a large workbook loads, real key presses reach an input on the page and are handled
//     before the load ends.
//
// Limits (Chromium only):
//  - The 404 is made by Playwright's route handler, not by the server, so it shows how the app
//    reacts to a 404 response, not how the test server or Netlify serves a missing file.
//  - The fetch-abort path (the 15 second stop) is not run here. It needs a 15 second wait and is
//    covered by the Node tests only.
//  - The responsiveness test shows that input events are handled while the load runs. It states no
//    time threshold, because none was measured. The load must still be running when the first key
//    press is handled, and the test fails if the load ended first.
//  - The large workbook is built at test time and is invented test material.

const SAMPLE_PATH = '/samples/commission-basic.xlsx';
const SAMPLE_LABEL = 'Commission plan';
const SAMPLE_FILE_NAME = 'commission-basic.xlsx';
const FETCH_FAILED_TEXT = 'Stopped fetching the sample: the request failed. You can select the sample again.';
const COOKIE_NAME = 'coldspot_probe';

interface SampleRequestRecord {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
}

// Records every request under /samples/ with its full headers (allHeaders includes cookie and
// referer, which Request.headers() leaves out).
function watchSampleRequests(page: Page): { done: () => Promise<SampleRequestRecord[]> } {
  const pending: Promise<SampleRequestRecord>[] = [];
  page.on('request', (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith('/samples/')) return;
    pending.push(
      request.allHeaders().then((headers) => ({ method: request.method(), path, headers })),
    );
  });
  return { done: (): Promise<SampleRequestRecord[]> => Promise.all(pending) };
}

function openSampleButton(page: Page): ReturnType<Page['getByRole']> {
  return page.getByRole('button', { name: SAMPLE_LABEL, exact: true });
}

function summaryRegion(page: Page): ReturnType<Page['getByRole']> {
  return page.getByRole('region', { name: 'Workbook summary' });
}

test.describe('sample request', () => {
  test('opening a sample sends one same-origin request to the fixed path with no cookie and no referrer', async ({ page, context }) => {
    await context.addCookies([{ name: COOKIE_NAME, value: 'present', url: APP_ORIGIN }]);
    const watcher = watchSampleRequests(page);
    await page.goto('/');

    await openSampleButton(page).click();
    await expect(summaryRegion(page)).toBeVisible();
    await expect(summaryRegion(page).getByRole('heading', { name: SAMPLE_FILE_NAME })).toBeVisible();

    const requests = await watcher.done();
    expect(requests.map((entry) => `${entry.method} ${entry.path}`)).toEqual([`GET ${SAMPLE_PATH}`]);
    const [only] = requests;
    expect(only?.headers['cookie']).toBeUndefined();
    expect(only?.headers['referer']).toBeUndefined();
  });

  test('control: a default fetch of the same file carries the cookie and the referrer', async ({ page, context }) => {
    await context.addCookies([{ name: COOKIE_NAME, value: 'present', url: APP_ORIGIN }]);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    const watcher = watchSampleRequests(page);

    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${SAMPLE_PATH}`);

    const requests = await watcher.done();
    expect(requests.length).toBe(1);
    expect(requests[0]?.headers['cookie']).toContain(`${COOKIE_NAME}=present`);
    expect(requests[0]?.headers['referer']).toBeDefined();
  });

  test('a 404 for the sample shows the fetching message and a second selection fetches again from the beginning', async ({ page }) => {
    let calls = 0;
    await page.route(`**${SAMPLE_PATH}`, async (route) => {
      calls += 1;
      if (calls === 1) {
        await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
      } else {
        await route.continue();
      }
    });
    const watcher = watchSampleRequests(page);
    await page.goto('/');

    await openSampleButton(page).click();
    const banner = page.getByTestId('message-banner');
    await expect(banner).toHaveText(FETCH_FAILED_TEXT);
    await expect(banner).toContainText('fetching the sample');
    await expect(summaryRegion(page)).toHaveCount(0);
    expect(calls).toBe(1);

    // The failed fetch leaves the button usable. The second selection makes a new request.
    await expect(openSampleButton(page)).toBeEnabled();
    await openSampleButton(page).click();
    await expect(summaryRegion(page).getByRole('heading', { name: SAMPLE_FILE_NAME })).toBeVisible();
    await expect(banner).toHaveCount(0);
    expect(calls).toBe(2);

    const requests = await watcher.done();
    expect(requests.map((entry) => `${entry.method} ${entry.path}`)).toEqual([`GET ${SAMPLE_PATH}`, `GET ${SAMPLE_PATH}`]);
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
}

declare global {
  interface Window {
    probeInputLog?: InputRecord[];
  }
}

test.describe('responsiveness', () => {
  test('input events are handled while a large workbook loads', async ({ page }) => {
    test.setTimeout(180_000);
    const bytes = largeWorkbook();
    expect(bytes.byteLength).toBeLessThan(MAX_FILE_BYTES);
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
        const summary = document.querySelector('section[aria-label="Workbook summary"]');
        log.push({ loading: fileInput !== null && fileInput.disabled && summary === null, at: performance.now() });
      });
      document.body.appendChild(probe);
      probe.focus();
    });

    await page.locator('input[type="file"]').setInputFiles({
      name: 'big.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(bytes),
    });

    // Real key presses, sent until the summary appears. Each one must be handled by the page.
    const summary = summaryRegion(page);
    let presses = 0;
    do {
      await page.keyboard.press('a');
      presses += 1;
    } while (!(await summary.isVisible()) && presses < 5000);
    await expect(summary).toBeVisible({ timeout: 120_000 });

    const log = await page.evaluate(() => window.probeInputLog ?? []);
    const duringLoad = log.filter((entry) => entry.loading);
    test.info().annotations.push({
      type: 'measured',
      description: `${String(log.length)} input events handled, ${String(duringLoad.length)} while the load ran, file ${String(bytes.byteLength)} bytes`,
    });
    expect(duringLoad.length).toBeGreaterThanOrEqual(1);
  });
});
