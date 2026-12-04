import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { dropZoneInput, formulaWorkbook, horizontalOverflow, LONG_MS, runSampleButton, runTheSample } from './helpers';

// Cold Read group 19 (deep review round 3), task 19.17. Target: the production build served by
// e2e/server.ts, in Chromium. Method: computed styles and boxes of the live elements at 390 and 1440
// pixels. Limits: Chromium only; boxes and computed colours, not a pixel diff.
// Covers findings 1 (placeholder and invalid colours, the empty-field message), 2 (the recheck card
// height), 3 (font and centre line of the band buttons) and 10 (the Landing inset).

const BROKEN_RGB = 'rgb(214, 31, 91)';
const INK_2_RGB = 'rgb(76, 102, 121)';
const REF_INK_RGB = 'rgb(11, 79, 110)';

async function openFindings(page: Page): Promise<void> {
  await runTheSample(page);
  await page.locator('.view-switch').getByRole('button', { name: 'Findings', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Findings', exact: true })).toBeVisible();
}

test('finding 2: the recheck card is compact at 390px and one row at 1440px', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.setViewportSize({ width: 390, height: 844 });
  await openFindings(page);
  const card = page.locator('.recheck-row');
  await card.scrollIntoViewIfNeeded();
  const phone = await card.boundingBox();
  expect(phone, 'recheck card box at 390').not.toBeNull();
  // It was about 560px tall. The icon and sentence, then one full-width button, fit well under 200px.
  expect(phone?.height ?? 999).toBeLessThan(200);
  const button = await card.getByRole('button', { name: 'Choose a file' }).boundingBox();
  const text = await card.locator('.recheck-text').boundingBox();
  expect(button !== null && text !== null && button.y >= text.y, 'button is under or beside the sentence').toBe(true);
  expect(button !== null && phone !== null && button.x >= phone.x && button.x + button.width <= phone.x + phone.width, 'button inside the card').toBe(true);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await card.scrollIntoViewIfNeeded();
  const desk = await card.boundingBox();
  const deskButton = await card.getByRole('button', { name: 'Choose a file' }).boundingBox();
  const deskText = await card.locator('.recheck-text').boundingBox();
  expect(desk?.height ?? 999, 'one row at 1440').toBeLessThan(110);
  expect(deskButton !== null && deskText !== null && deskButton.x > deskText.x + deskText.width - 1, 'button at the right of the sentence').toBe(true);
  // The drop behaviour is unchanged: the card still holds the file input.
  await expect(card.locator('input[type="file"]')).toHaveCount(1);
});

test('finding 3 and 10: the band buttons use the page font, share a centre line, and the Landing inset matches', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(runSampleButton(page)).toBeVisible();
  const own = page.getByRole('button', { name: 'Use my own workbook' });
  const family = await own.evaluate((el) => getComputedStyle(el).fontFamily);
  expect(family).toContain('Plus Jakarta Sans');
  const a = await runSampleButton(page).boundingBox();
  const b = await own.boundingBox();
  expect(a !== null && b !== null).toBe(true);
  if (a !== null && b !== null) expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))).toBeLessThan(1.5);

  await page.setViewportSize({ width: 390, height: 844 });
  const loop = await page.locator('.card.loop').boundingBox();
  const open = await page.locator('.open-card').boundingBox();
  // Cards run 12px from each edge (366px wide), as the other screens' cards do.
  for (const box of [loop, open]) {
    expect(box?.x).toBeCloseTo(12, 0);
    expect(box?.width).toBeCloseTo(366, 0);
  }
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
});

test('finding 1: placeholders read as hints, an empty field says it is empty, and invalid fields are raspberry', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await dropZoneInput(page).setInputFiles(formulaWorkbook());
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
  const slot = page.locator('.cell-slot input').first();
  const colours = await slot.evaluate((el) => ({ placeholder: getComputedStyle(el, '::placeholder').color, typed: getComputedStyle(el).color }));
  expect(colours.placeholder).toBe(INK_2_RGB);
  expect(colours.typed).toBe(REF_INK_RGB);
  expect(colours.placeholder).not.toBe(colours.typed);

  await page.getByRole('button', { name: /^Add (another )?rule$/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'This rule needs a fix', exact: true })).toBeVisible();
  const alert = page.locator('.fix-hints');
  await expect(alert).toContainText('cell is empty.');
  expect(await alert.innerText()).not.toMatch(/\w+! is not an address/);
  const invalid = page.locator('input[aria-invalid="true"]').first();
  const style = await invalid.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { border: cs.borderTopColor, background: cs.backgroundColor, fontFamily: cs.fontFamily };
  });
  expect(style.border).toBe(BROKEN_RGB);
  expect(style.background).toBe('rgb(255, 247, 250)');
  expect(style.fontFamily).toContain('Plus Jakarta Sans');
});
