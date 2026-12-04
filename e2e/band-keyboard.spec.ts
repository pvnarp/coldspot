import { expect, test } from '@playwright/test';
import { APP_ORIGIN } from './fixtures';

// IAC-737 strict review fix: "Use my own workbook" in the Top_Band is a real button. Target: the
// production build served by e2e/server.ts. Method: real key presses. Tab from "Run the sample"
// reaches the button, and Enter opens the browser's file chooser. Limits: Chromium only; the chooser
// is cancelled, no file is chosen.

test('Tab reaches "Use my own workbook" after "Run the sample" and Enter opens the file chooser', async ({ page }) => {
  await page.goto(APP_ORIGIN);
  const run = page.getByRole('button', { name: 'Run the sample' });
  const own = page.getByRole('button', { name: 'Use my own workbook' });
  await expect(own).toBeEnabled();
  await run.focus();
  await page.keyboard.press('Tab');
  await expect(own).toBeFocused();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  expect(await chooser).toBeTruthy();
});
