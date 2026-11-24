import { expect, test } from '@playwright/test';

// Checks that the dev image can launch Chromium as the node user. It loads
// an inline page and makes no network request.
test('Chromium launches and renders a trivial page', async ({ page }) => {
  await page.setContent('<!doctype html><title>smoke</title><h1 id="hello">Coldspot</h1>');
  await expect(page.locator('#hello')).toHaveText('Coldspot');
  await expect(page).toHaveTitle('smoke');
});
