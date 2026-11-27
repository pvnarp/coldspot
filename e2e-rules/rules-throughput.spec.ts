import { expect, test } from '@playwright/test';

// Rules throughput measurement (task 28.3, requirements 6.6 and 20.4).
//
// This is a measurement, not a pass or fail test of speed. It opens the bundled sample
// "Planted pair: clean copy" on the production page `/`, with the shipped sample file, the real App
// and the real workers (PR #68 review round 1, should fix 4). That sample's bundled rule
// holds, so the Check runs the rule's whole scenario budget and no break stops it early. The test
// presses "Check rules", waits for the rule to show Holds, reads the tried count from the Holds
// sentence, and prints the scenarios per second and the total time. It exists to decide whether
// the batch call CR-D2 is ever needed.
//
// The only assertions are workload preconditions: the Check finished with the Holds status, and
// the sentence carried a tried count of exactly 2,001, the rule's 2,000 probes plus the baseline
// for this sample, so a printed rate always rests on a finished full-budget Check (PR #68 review
// round 1, should fix 3). There is no speed threshold.
//
// Limits: Chromium only. One sample, one rule, one machine, one run. The total time is wall clock
// from the click to the moment the Holds status was seen by polling, so it includes up to one
// polling interval and the render. The tried count is read from the panel text, not from engine
// internals. The sample workbook is invented test material.

// 2,000 probes plus the baseline run for this sample's bundled Direction rule, which holds, so no
// narrowing runs (PR #68 review round 1, should fix 3).
const FULL_BUDGET_TRIED = 2001;
const SAMPLE_BUTTON = 'Planted pair: clean copy';

test.describe('rules check throughput', () => {
  test('measures scenarios per second for a full-budget Check on a sample', async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto('/');
    const sampleButton = page.getByRole('button', { name: SAMPLE_BUTTON, exact: true });
    await expect(sampleButton).toBeEnabled();
    await sampleButton.click();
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
    expect(tried, 'the Check tried the full scenario budget').toBe(FULL_BUDGET_TRIED);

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
