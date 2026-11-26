import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ColdspotHarness } from '../e2e/harness';
import { HARNESS_PAGE_PATH } from '../e2e/server';

// Rules throughput measurement (task 28.3, requirements 6.6 and 20.4).
//
// This is a measurement, not a pass or fail test of speed. It opens the bundled sample
// "Planted pair: clean copy" through the real App and the real workers. That sample's bundled rule
// holds, so the Check runs the rule's whole scenario budget and no break stops it early. The test
// presses "Check rules", waits for the rule to show Holds, reads the tried count from the Holds
// sentence, and prints the scenarios per second and the total time. It exists to decide whether
// the batch call CR-D2 is ever needed.
//
// The only assertions are that the Check finished with the Holds status and that the sentence
// carried a tried count above zero, so a printed rate always rests on a finished Check.
//
// Limits: Chromium only. One sample, one rule, one machine, one run. The total time is wall clock
// from the click to the moment the Holds status was seen by polling, so it includes up to one
// polling interval and the render. The tried count is read from the panel text, not from engine
// internals. The sample workbook is invented test material. The harness page is served under its
// own path prefix, so the sample request is answered by the test from the same file in
// public/samples/ (the request itself is not checked here).

const SAMPLES_DIR = join(process.cwd(), 'public', 'samples');
const SAMPLE_BUTTON = 'Planted pair: clean copy';

test.describe('rules check throughput', () => {
  test('measures scenarios per second for a full-budget Check on a sample', async ({ page }) => {
    test.setTimeout(300_000);
    // The harness bundle is served under its own prefix, so its sample fetch does not reach
    // dist/samples/. Answer the fetch with the same bundled file from public/samples/.
    await page.route('**/samples/*.xlsx', async (route) => {
      const name = basename(new URL(route.request().url()).pathname);
      await route.fulfill({ body: readFileSync(join(SAMPLES_DIR, name)), contentType: 'application/octet-stream' });
    });
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    await page.evaluate(() => {
      (window.coldspotHarness as ColdspotHarness).mountApp();
    });

    await page.getByRole('button', { name: SAMPLE_BUTTON, exact: true }).click();
    const checkButton = page.getByRole('button', { name: 'Check rules' });
    await expect(checkButton).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.rule-result')).toHaveCount(1);

    const start = Date.now();
    await checkButton.click();
    const holds = page.locator('.rule-result[data-status="holds"]');
    await expect(holds).toHaveCount(1, { timeout: 240_000 });
    const totalMs = Date.now() - start;

    const text = await holds.first().innerText();
    const match = /tried ([\d,]+) /.exec(text);
    expect(match, 'the Holds sentence carries a tried count').not.toBeNull();
    const tried = Number((match?.[1] ?? '0').replaceAll(',', ''));
    expect(tried).toBeGreaterThan(0);

    const perSecond = totalMs === 0 ? 'n/a' : ((tried * 1000) / totalMs).toFixed(1);
    const line =
      `rules-throughput: sample ${SAMPLE_BUTTON}, ${String(tried)} scenarios tried, ` +
      `total ${String(totalMs)} ms (wall clock from the click), ${perSecond} scenarios per second`;
    // The measured values go to the runner's output, not the console (lint keeps console writes
    // to src/log/safeLog.ts). They are counts and times only, never cell values.
    process.stdout.write(`${line}\n`);
    test.info().annotations.push({ type: 'measured', description: line });
  });
});
