import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ColdspotHarness } from '../e2e/harness';
import { HARNESS_PAGE_PATH } from '../e2e/server';

// Rules click-through test (task 28.4, requirements 18.4, 18.5, 18.9, 18.11, 18.13 and 20.4).
//
// For each of the four bundled rules-check samples, the test mounts the real App on the harness
// page, presses the sample's button (the real Import_Worker then the real Engine_Worker load it),
// presses "Check rules", waits for the Check to finish, and reads the statuses shown in the
// Rules_Panel (the data-status of each .rule-result block).
//
//   AI-built commission sheet (mistaken): its one rule is Broken (criterion 5, and 7 for the status).
//   Correct commission sheet (clean): its one rule Holds, and no result is Broken, Can't test or
//     Not run, and no result carries a Lookup_Warning note (criteria 4 and 9).
//   Planted mistake sheet (mistaken): its one rule is Broken (criteria 5 and 11).
//   Planted clean copy (clean): its one rule Holds, with the same checks as the correct sheet
//     (criteria 4 and 13).
//
// Limits: Chromium only. The test reads statuses, status labels and notes as the panel shows them.
// It does not check the Breaking_Input figures (criteria 7 and 11 give them), the sample
// descriptions, or the Expected_Status of each rule beyond these statuses. "No flag" is read as
// no note beside the status and no status other than Holds; the Findings panel is not read. One
// run on one machine. The samples are invented test material. The harness page is served under its
// own path prefix, so the sample request is answered by the test from the same file in
// public/samples/ (the request itself is not checked here).

const SAMPLES_DIR = join(process.cwd(), 'public', 'samples');

interface SampleCase {
  readonly button: string;
  readonly expected: 'broken' | 'holds';
  readonly criteria: string;
}

const CASES: readonly SampleCase[] = [
  { button: 'AI-built commission sheet', expected: 'broken', criteria: '18.5' },
  { button: 'Correct commission sheet', expected: 'holds', criteria: '18.4 and 18.9' },
  { button: 'Planted mistake: more sales, less pay', expected: 'broken', criteria: '18.5 and 18.11' },
  { button: 'Planted pair: clean copy', expected: 'holds', criteria: '18.4 and 18.13' },
];

async function openSampleAndCheck(page: Page, button: string): Promise<void> {
  await page.route('**/samples/*.xlsx', async (route) => {
    const name = basename(new URL(route.request().url()).pathname);
    await route.fulfill({ body: readFileSync(join(SAMPLES_DIR, name)), contentType: 'application/octet-stream' });
  });
  await page.goto(HARNESS_PAGE_PATH);
  await page.waitForSelector('html[data-harness="ready"]');
  await page.evaluate(() => {
    (window.coldspotHarness as ColdspotHarness).mountApp();
  });
  await page.getByRole('button', { name: button, exact: true }).click();
  const checkButton = page.getByRole('button', { name: 'Check rules' });
  await expect(checkButton).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.rule-result')).toHaveCount(1);
  await checkButton.click();
  // Wait for the Check to finish: the button is back and the rule has a result.
  await expect(page.locator('.rule-result[data-status="none"]')).toHaveCount(0, { timeout: 240_000 });
  await expect(checkButton).toBeVisible({ timeout: 240_000 });
}

test.describe('rules check click-through on the bundled samples', () => {
  for (const sample of CASES) {
    test(`${sample.button}: ${sample.expected} (criteria ${sample.criteria})`, async ({ page }) => {
      test.setTimeout(300_000);
      await openSampleAndCheck(page, sample.button);

      const results = page.locator('.rule-result');
      await expect(results).toHaveCount(1);
      await expect(results.first()).toHaveAttribute('data-status', sample.expected);

      const statuses = await page.locator('.rule-result').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-status') ?? 'none'),
      );
      test.info().annotations.push({ type: 'statuses', description: statuses.join(', ') });

      if (sample.expected === 'holds') {
        expect(statuses.filter((status) => status !== 'holds')).toEqual([]);
        await expect(page.locator('.rule-note')).toHaveCount(0);
        await expect(page.locator('.rule-broken, .rule-cant-test, .rule-not-run')).toHaveCount(0);
      } else {
        await expect(page.locator('.rule-result[data-status="broken"] .rule-broken')).toHaveCount(1);
      }
    });
  }
});
