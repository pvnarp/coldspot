import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ColdspotHarness } from '../e2e/harness';
import { APP_ORIGIN, markerWorkbook, recordRequests } from '../e2e/fixtures';
import { HARNESS_PAGE_PATH, shippedWorkers } from '../e2e/server';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Rules request-observing test (task 28.1, requirements 17.2, 17.6 and 20.4).
//
// The marker workbook of spec 1 is opened through the harness's real service (Import_Worker, then
// Engine_Worker), the real App is mounted, and three rules whose parameters hold marker strings are
// added through the Rule_Editor: a valid Direction rule, a Direction rule that names a marked sheet
// and cell that do not exist (so it is Not_Run), and a Bounds rule over the marked sheet. The
// "Check rules" button is pressed and the Check runs with the real workers.
//
// Every request from the page and from both workers must be a GET with no body to a URL in an exact
// allowed list: the harness page, the scripts the harness page needs to start (found from the
// page's own script and link tags), and the two shipped worker scripts. No URL, header name, header
// value or body may hold a marker. One control checks that a marker in a request header is found,
// so an empty result can fail.
//
// Limits: Chromium only. The recorder listens on the page and the browser context, and a request
// that neither reports cannot be seen. One marker workbook and three rules are covered, not every
// rule kind or every code path. Sample workbooks are not opened here.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, '..', 'dist');

async function fillByLabel(page: Page, label: string, value: string): Promise<void> {
  await page.getByRole('form', { name: 'New rule' }).getByLabel(label, { exact: true }).fill(value);
}

test.describe('rules check makes no network request', () => {
  test('adding rules with marker parameters and running a Check sends no marker and no unlisted request', async ({ page }) => {
    const workbook = markerWorkbook('rulesnonet1');
    const workers = shippedWorkers(DIST);
    const allowedWorkers = new Set([`${APP_ORIGIN}${workers.engine}`, `${APP_ORIGIN}${workers.import}`]);
    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');

    // Everything the page loads to start, before any workbook is opened, is the allowed bootstrap.
    await recorder.settle();
    const bootstrap = new Set(recorder.all().map((entry) => entry.url));
    expect(bootstrap.has(`${APP_ORIGIN}${HARNESS_PAGE_PATH}`)).toBe(true);

    await page.evaluate(() => {
      (window.coldspotHarness as ColdspotHarness).mountApp();
    });
    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');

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

    await page.getByRole('button', { name: 'Check rules' }).click();
    // The Check is done when every rule shows a status and the button is back.
    await expect(page.getByRole('button', { name: 'Check rules' })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.rule-result[data-status="none"]')).toHaveCount(0);

    await recorder.settle();
    const requests = recorder.all();
    expect(requests.filter((entry) => !entry.headersComplete).map((entry) => entry.url)).toEqual([]);
    const urls = requests.map((entry) => entry.url);
    for (const url of allowedWorkers) expect(urls, `${url} was requested`).toContain(url);

    const rejected = requests
      .filter(
        (entry) =>
          !(entry.method === 'GET' && entry.postData === null && (bootstrap.has(entry.url) || allowedWorkers.has(entry.url))),
      )
      .map((entry) => `${entry.method} ${entry.url}`);
    expect(rejected).toEqual([]);

    const markers = [...workbook.markers, `${workbook.marker}_NoSheet`, `${workbook.marker}_X1`, `${workbook.marker}_Y1`];
    for (const marker of markers) {
      expect(recorder.withText(marker), `a request carries the marker ${marker}`).toEqual([]);
      expect(recorder.withText(encodeURIComponent(marker)), `a request carries the encoded marker ${marker}`).toEqual([]);
    }

    // Control: a marker that travels only in a header name is found by the same search.
    const nameText = `${workbook.marker}_H`;
    await page.setExtraHTTPHeaders({ [`x-${nameText}`]: '1' });
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`);
    await recorder.settle();
    expect(recorder.withText(nameText).map((entry) => entry.url)).toEqual([`${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`]);
  });
});
