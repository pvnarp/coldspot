import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { LONG_MS } from './helpers';

// Requirement 39 (task group 28, IAC-742) in the browser: each sample in "Other sample sheets" opens
// on Step 2 with its preset rules filled and "Check rules" enabled, and starts no Check by itself.
// A sample whose preset holds then reaches All clear when "Check rules" is pressed.
//
// Method: the production build served by e2e/server.ts, in Chromium, with the real engine worker.
// Limits: Chromium only. The AI-built sheet is the hero, left out of the list, so its preset (the
// same as Run the sample's) is covered by `src/rules/bundled/presetRules.test.ts` and the existing
// Run the sample specs, not here. The broken planted sheet's Check is covered by e2e/demo-path.spec.ts.

interface Case {
  title: string;
  rules: number;
  outcome: 'allClear' | 'none';
}

const CASES: readonly Case[] = [
  { title: 'Commission plan', rules: 1, outcome: 'allClear' },
  { title: 'Findings tour', rules: 2, outcome: 'none' },
  { title: 'Correct commission sheet', rules: 1, outcome: 'allClear' },
  { title: 'Planted mistake: more sales, less pay', rules: 1, outcome: 'none' },
  { title: 'Planted pair: clean copy', rules: 1, outcome: 'allClear' },
];

async function openFromList(page: Page, title: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({
    timeout: LONG_MS,
  });
}

for (const c of CASES) {
  test(`${c.title}: opens on Step 2 with ${String(c.rules)} preset rule(s) and no Check started`, async ({ page }) => {
    test.setTimeout(LONG_MS);
    await openFromList(page, c.title);
    await expect(page.locator('.say-rules .say-rule')).toHaveCount(c.rules);
    const check = page.getByRole('button', { name: 'Check rules', exact: true });
    await expect(check).toBeEnabled();
    // No Check starts on its own: Step 2 stays, with no Checking screen.
    await page.waitForTimeout(1500);
    await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Checking your rules', exact: true })).toHaveCount(0);
    if (c.outcome === 'allClear') {
      await check.click();
      await expect(page.getByRole('heading', { level: 1, name: 'All clear', exact: true })).toBeVisible({ timeout: LONG_MS });
    }
  });
}

test('a sample card opens when its description is clicked', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.goto('/');
  await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
  const card = page.getByRole('button', { name: 'Correct commission sheet', exact: true });
  await expect(card).toHaveCSS('cursor', 'pointer');
  expect((await card.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await card.locator('.sd').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({
    timeout: LONG_MS,
  });
});
