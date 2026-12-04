import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { horizontalOverflow, LONG_MS, runTheSample } from './helpers';

// Cold Read group 20 (Requirement 32, the Overview card to the mock), task 20.12. Target: the production
// build served by e2e/server.ts, in Chromium, on the hero sample ("Run the sample"). Method: boxes and
// computed styles of the live elements at 390 and 1440 pixels. Limits: Chromium only; geometry and
// computed styles, not a pixel diff. Screenshots go to local/design-shots/ (git-ignored) for the eye.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(HERE, '..', 'local', 'design-shots');

for (const width of [390, 1440]) {
  test(`the Workbook overview card at ${String(width)}px: map, ghost and width`, async ({ page }) => {
    test.setTimeout(LONG_MS);
    await page.setViewportSize({ width, height: 900 });
    await runTheSample(page);
    const card = page.locator('section[aria-label="Workbook overview"]');
    await card.scrollIntoViewIfNeeded();
    const wrap = card.locator('.map-wrap');
    await expect(wrap).toBeVisible();

    // Item 3: no inner vertical scroll and no clipped row.
    const scroll = await wrap.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      maxHeight: getComputedStyle(el).maxHeight,
    }));
    expect(scroll.maxHeight, 'no fixed height').toBe('none');
    expect(scroll.scrollHeight, 'no inner vertical scroll').toBeLessThanOrEqual(scroll.clientHeight);
    const frame = await wrap.boundingBox();
    const rows = await card.locator('.map .mr').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
      }),
    );
    expect(rows.length, 'a header row and several rows').toBeGreaterThan(3);
    for (const row of rows) {
      expect(row.top, 'row inside the frame at the top').toBeGreaterThanOrEqual((frame?.y ?? 0) - 0.5);
      expect(row.bottom, 'row inside the frame at the bottom').toBeLessThanOrEqual((frame?.y ?? 0) + (frame?.height ?? 0) + 0.5);
    }

    // Item 3: 20px columns, 18px cells, a 3px gap.
    const cell = await card.locator('.map .mr i').first().boundingBox();
    expect(cell?.width).toBe(20);
    expect(cell?.height).toBe(18);
    const gap = await card.locator('.map').evaluate((el) => getComputedStyle(el).rowGap);
    expect(gap).toBe('3px');

    // Item 4: the ghost glow is centred on its cell (no offset in the shadow, the svg on the cell centre).
    const ghost = card.locator('.map i.gh');
    await expect(ghost).toHaveCount(1);
    const shadow = await ghost.evaluate((el) => getComputedStyle(el).boxShadow);
    const outer = shadow.split(/,(?![^(]*\))/).map((s) => s.trim()).filter((s) => !s.includes('inset'));
    expect(outer.length, 'one outer glow').toBe(1);
    expect(outer[0], 'no x or y offset').toMatch(/ 0px 0px \d+px \d+px/);
    const cellBox = await ghost.boundingBox();
    const iconBox = await ghost.locator('svg').boundingBox();
    expect(cellBox !== null && iconBox !== null).toBe(true);
    if (cellBox !== null && iconBox !== null) {
      expect(Math.abs(cellBox.x + cellBox.width / 2 - (iconBox.x + iconBox.width / 2))).toBeLessThanOrEqual(1);
      expect(Math.abs(cellBox.y + cellBox.height / 2 - (iconBox.y + iconBox.height / 2))).toBeLessThanOrEqual(1);
    }
    await expect(ghost).toHaveAttribute('aria-label', /^Open details for .+, which broke a rule$/);

    // Items 1, 2 and 6: the coverage line, the sheet pills and the cover rows.
    await expect(card.locator('.covstat')).toHaveText(/^Rules watch \d+ of the \d+ formula cells on .+\. Point at a rule to see its cells\.$/);
    expect(await card.locator('.sheets button[aria-pressed="true"]').count()).toBe(1);
    await expect(card.locator('.cover li.broken .rt')).toHaveText('Rule 1 broke');

    // Item 5 and the card: no sideways overflow of the card or the page, the map column fills the card.
    const widths = await card.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(widths.scroll, 'card has no sideways overflow').toBeLessThanOrEqual(widths.client);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    const cardBox = await card.boundingBox();
    const legendBox = await card.locator('.maplegend').boundingBox();
    expect(cardBox !== null && frame !== null && legendBox !== null).toBe(true);
    if (cardBox !== null && frame !== null && legendBox !== null) {
      expect(frame.x + frame.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
      // No indent: the map panel and the legend start at the same left edge.
      expect(Math.abs(frame.x - legendBox.x)).toBeLessThanOrEqual(1);
    }
    // Item 5: the cover rows start at the left edge of their column, with no list indent.
    const column = await card.locator('.stack-lg').boundingBox();
    const firstRow = await card.locator('.cover li > button').first().boundingBox();
    expect(column !== null && firstRow !== null && Math.abs(firstRow.x - column.x) <= 1, 'cover rows have no indent').toBe(true);
    // J3: the "Rules" label (.cover-title) is gone from the card.
    await expect(card.locator('.cover-title')).toHaveCount(0);
    const cols = await card.locator('.mapgrid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(cols, width >= 700 ? 'map and rules side by side' : 'one column on a phone').toBe(width >= 700 ? 2 : 1);

    mkdirSync(OUT, { recursive: true });
    await card.screenshot({ path: join(OUT, `overview-card-${String(width)}.png`) });
  });
}

test('pointing at a rule row marks its cells on the map', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.setViewportSize({ width: 1440, height: 900 });
  await runTheSample(page);
  const card = page.locator('section[aria-label="Workbook overview"]');
  const row = card.locator('.cover li').first().locator('button').first();
  await expect(card.locator('.map')).not.toHaveClass(/focus/);
  await row.hover();
  await expect(card.locator('.map')).toHaveClass(/focus/);
  expect(await card.locator('.map i.on').count()).toBeGreaterThan(1);
  await page.mouse.move(0, 0);
  await expect(card.locator('.map')).not.toHaveClass(/focus/);
});
