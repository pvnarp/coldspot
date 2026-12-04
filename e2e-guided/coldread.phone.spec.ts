import { expect, test } from '@playwright/test';
import { horizontalOverflow, LONG_MS, runSampleButton, runTheSample } from './helpers';

// Phone width of the Cold Read layout (cold-read-design, task 14.2).
//
// Method: the production build in Chromium at 320, 390 and 640 px wide. On the Landing, and on the
// Overview and Findings of the hero sample run, the page does not scroll sideways and the heat button
// is inside the viewport. The Workbook_Map frame scrolls inside itself and is not part of the page's
// overflow. Step 2 is not visited here: layouts.spec.ts walks it at 360 and 320.
// Limits: Chromium only; boxes and scroll widths, not pixels.

for (const width of [320, 390, 640]) {
  test(`the Cold Read layout fits at ${width}px`, async ({ page }) => {
    test.setTimeout(LONG_MS);
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(runSampleButton(page)).toBeVisible();
    expect(await horizontalOverflow(page), 'landing overflow').toBeLessThanOrEqual(0);
    const box = await runSampleButton(page).boundingBox();
    expect(box !== null && box.x >= 0 && box.x + box.width <= width, 'Run the sample inside the viewport').toBe(true);

    await runTheSample(page);
    expect(await horizontalOverflow(page), 'overview overflow').toBeLessThanOrEqual(0);
    await page.locator('.view-switch').getByRole('button', { name: 'Findings', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Findings', exact: true })).toBeVisible();
    expect(await horizontalOverflow(page), 'findings overflow').toBeLessThanOrEqual(0);
    const heat = page.locator('.heat-button').first();
    await expect(heat).toBeVisible();
    const hb = await heat.boundingBox();
    expect(hb !== null && hb.x >= 0 && hb.x + hb.width <= width, 'heat button inside the viewport').toBe(true);
  });
}
