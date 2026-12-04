import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { horizontalOverflow, LONG_MS, overviewHeading, runSampleButton, runTheSample } from './helpers';

// Cold Read group 25 (Requirement 37), task 25.4: the header brand link and the footer. Target: the
// production build served by e2e/server.ts, in Chromium, on the hero sample. Method: clicks, boxes and
// computed styles of the live elements at 390 and 1440px. Limits: Chromium only; boxes, not a pixel
// diff. Screenshots of the header and the footer at 390 go to local/design-shots/ (git-ignored).

const HERE = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(HERE, '..', 'local', 'design-shots');

test('the brand link goes back to the start page from the Overview', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await runTheSample(page);
  await expect(overviewHeading(page)).toBeVisible();
  await page.getByRole('button', { name: 'Coldspot, back to start' }).click();
  await expect(runSampleButton(page)).toBeVisible();
  await expect(overviewHeading(page)).toHaveCount(0);
  await expect(page).toHaveTitle('Coldspot: Open a sheet');
});

test('the footer "Start a check" goes back to the start page from the Overview', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await runTheSample(page);
  await page.locator('footer.footer-credit').getByRole('button', { name: 'Start a check' }).click();
  await expect(runSampleButton(page)).toBeVisible();
  await expect(overviewHeading(page)).toHaveCount(0);
});

test('at 390px the header brand keeps its box, the footer stacks, links are 44px, a screenshot is saved', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/');
  const brand = page.getByRole('button', { name: 'Coldspot, back to start' });
  const before = await brand.boundingBox();
  await brand.hover();
  await brand.focus();
  const after = await brand.boundingBox();
  expect(after).toEqual(before);
  await runTheSample(page);
  const footer = page.locator('footer.footer-credit');
  await footer.scrollIntoViewIfNeeded();
  for (const link of [footer.getByRole('button', { name: 'Start a check' }), footer.getByRole('link', { name: 'Source on GitHub' })]) {
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const brandBox = await footer.locator('.appfoot-brand').boundingBox();
  const linksBox = await footer.locator('.links').boundingBox();
  expect((linksBox?.y ?? 0) >= (brandBox?.y ?? 0) + (brandBox?.height ?? 0) - 1).toBe(true);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  mkdirSync(OUT, { recursive: true });
  await page.locator('header.top-band').screenshot({ path: join(OUT, 'brand-footer-390-header.png') });
  await footer.screenshot({ path: join(OUT, 'brand-footer-390-footer.png') });
});

test('at 1440px the footer has the brand left, the links right and the fine print below', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const footer = page.locator('footer.footer-credit');
  await footer.scrollIntoViewIfNeeded();
  const brand = await footer.locator('.appfoot-brand').boundingBox();
  const links = await footer.locator('.links').boundingBox();
  const fine = await footer.locator('.appfoot-fine').boundingBox();
  expect(brand && links && fine).toBeTruthy();
  expect((brand?.x ?? 0) + (brand?.width ?? 0)).toBeLessThanOrEqual(links?.x ?? 0);
  expect(Math.abs((brand?.y ?? 0) - (links?.y ?? 0))).toBeLessThan(30);
  expect(fine?.y ?? 0).toBeGreaterThan((links?.y ?? 0) + (links?.height ?? 0) - 1);
});
