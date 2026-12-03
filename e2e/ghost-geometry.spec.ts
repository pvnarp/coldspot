import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

// Ghost marker geometry on the Overview's Workbook_Map (spec 3, task 13.11, Requirement 10.10).
//
// Drives the production build served by e2e/server.ts in Chromium: the Landing's "Run the sample"
// button runs the Guided_Run on the hero sample (commission-ai-built), the Overview appears, and the
// ghost marker on the broken tile is measured with getBoundingClientRect (through boundingBox). The
// marker and its backing must be 20 by 18 CSS pixels (0.5 px tolerance), lie fully inside the map,
// and overlap their tile. A screenshot of the map is saved to test-results/ghost-overview.png.
//
// Limits: Chromium only; it checks the first broken marker on the first sheet's map, at the default
// viewport, and does not check colours.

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

test('the ghost marker on the broken tile is 20 by 18 and inside the map', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Run the sample' }).click();

  const brokenTile = page.locator('.map-broken-tile').first();
  await expect(brokenTile).toBeVisible({ timeout: 60_000 });

  const marker = brokenTile.locator('svg.ghost-tile');
  const backing = brokenTile.locator('.ghost-backing');
  const map = page.locator('.map-svg').filter({ has: brokenTile }).first();
  const tileRect = brokenTile.locator('rect.tile');

  const markerBox = await boxOf(marker);
  const backingBox = await boxOf(backing);
  const mapBox = await boxOf(map);
  const tileBox = await boxOf(tileRect);

  await map.screenshot({ path: 'test-results/ghost-overview.png' });

  for (const box of [markerBox, backingBox]) {
    expect(Math.abs(box.width - 20)).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(box.height - 18)).toBeLessThanOrEqual(TOLERANCE);
  }

  expect(markerBox.x).toBeGreaterThanOrEqual(mapBox.x - TOLERANCE);
  expect(markerBox.y).toBeGreaterThanOrEqual(mapBox.y - TOLERANCE);
  expect(markerBox.x + markerBox.width).toBeLessThanOrEqual(mapBox.x + mapBox.width + TOLERANCE);
  expect(markerBox.y + markerBox.height).toBeLessThanOrEqual(mapBox.y + mapBox.height + TOLERANCE);

  const overlapWidth = Math.min(markerBox.x + markerBox.width, tileBox.x + tileBox.width) - Math.max(markerBox.x, tileBox.x);
  const overlapHeight = Math.min(markerBox.y + markerBox.height, tileBox.y + tileBox.height) - Math.max(markerBox.y, tileBox.y);
  expect(overlapWidth).toBeGreaterThan(0);
  expect(overlapHeight).toBeGreaterThan(0);
});
