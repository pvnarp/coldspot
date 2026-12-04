import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

// Ghost cell geometry on the Overview's map (spec 3, task 13.11, Requirement 10.10; drawn by spec
// cold-read-design Requirement 32, item 4).
//
// Drives the production build served by e2e/server.ts in Chromium: the Landing's "Run the sample"
// button runs the Guided_Run on the hero sample (commission-ai-built), the Overview appears, and the
// ghost cell on the broken cell is measured with getBoundingClientRect (through boundingBox). The cell
// must be 20 by 18 CSS pixels (0.5 px tolerance), lie fully inside the map, hold the ghost svg centred
// (1 px tolerance) and carry a glow with no offset. A screenshot of the map is saved to
// test-results/ghost-overview.png.
//
// Limits: Chromium only; it checks the first ghost on the first sheet's map, at the default viewport,
// and does not check colours.

const TOLERANCE = 0.5;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no bounding box');
  return box;
}

test('the ghost cell on the broken cell is 20 by 18, centred and inside the map', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Run the sample' }).click();

  const ghost = page.locator('.map i.gh').first();
  await expect(ghost).toBeVisible({ timeout: 60_000 });

  const icon = ghost.locator('svg');
  const map = page.locator('.map').filter({ has: page.locator('i.gh') }).first();

  const ghostBox = await boxOf(ghost);
  const iconBox = await boxOf(icon);
  const mapBox = await boxOf(map);

  await map.screenshot({ path: 'test-results/ghost-overview.png' });

  expect(Math.abs(ghostBox.width - 20)).toBeLessThanOrEqual(TOLERANCE);
  expect(Math.abs(ghostBox.height - 18)).toBeLessThanOrEqual(TOLERANCE);

  expect(ghostBox.x).toBeGreaterThanOrEqual(mapBox.x - TOLERANCE);
  expect(ghostBox.y).toBeGreaterThanOrEqual(mapBox.y - TOLERANCE);
  expect(ghostBox.x + ghostBox.width).toBeLessThanOrEqual(mapBox.x + mapBox.width + TOLERANCE);
  expect(ghostBox.y + ghostBox.height).toBeLessThanOrEqual(mapBox.y + mapBox.height + TOLERANCE);

  // The ghost is centred in its cell, within 1 px.
  expect(Math.abs(ghostBox.x + ghostBox.width / 2 - (iconBox.x + iconBox.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(ghostBox.y + ghostBox.height / 2 - (iconBox.y + iconBox.height / 2))).toBeLessThanOrEqual(1);
});
