import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { buildZip } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';

// Two broken tiles close together on the Overview's Workbook_Map (spec 3, PR #99 review 2, P2).
//
// Method: the production build served by e2e/server.ts in Chromium at 360 by 640 with touch. The test
// builds an invented one-sheet workbook in memory (A1 and C1 each fall to 0 when A2 passes 5 or 6; C4
// only makes the sheet 3 columns by 4 rows), uploads it, adds two "Never goes down" rules through the
// Say screen, checks them, and taps the centre of each ghost marker on the map. Each tap must open the
// Finding_Detail of that ghost's own rule. The map is 42 by 56 units, so the 44 unit hit squares of A1
// and C1 both clamp to the top left corner, and each covers the other's ghost. Two more taps land in
// the shared hit area away from both ghosts and must go to the nearer ghost.
//
// Limits: Chromium only, one workbook shape, one tap at the centre of each ghost at one viewport; it
// checks which rule opens, not colours.

const WORKBOOK_ROWS =
  `<row r="1"><c r="A1"><f>IF(A2&gt;5,0,A2)</f></c><c r="C1"><f>IF(A2&gt;6,0,A2)</f></c></row>` +
  `<row r="2"><c r="A2"><v>3</v></c></row>` +
  `<row r="4"><c r="C4"><v>1</v></c></row>`;

function workbookBytes(): Buffer {
  return Buffer.from(buildZip(xlsxParts([{ name: 'Sheet1', xml: worksheetXml(WORKBOOK_ROWS) }])));
}

async function addDirectionRule(page: Page, watched: string): Promise<void> {
  const card = page.locator('section.template-card[aria-label="Never goes down"]');
  await card.getByLabel('Watched cell', { exact: true }).fill(watched);
  await card.getByLabel('Input cell', { exact: true }).fill('A2');
  await card.getByLabel('Try values for A2 smallest').fill('0');
  await card.getByLabel('Try values for A2 largest').fill('10');
  await card.getByLabel('Try values for A2 step').fill('1');
  await card.getByRole('button', { name: 'Add rule' }).click();
  await expect(page.getByText(`${watched} should never go down`).first()).toBeVisible();
}

async function tapCentre(page: Page, locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no bounding box');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

test.use({ viewport: { width: 360, height: 640 }, hasTouch: true });

test('a tap on each of two close ghosts opens that ghost own rule', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'overlap.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: workbookBytes(),
  });
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold' })).toBeVisible({ timeout: 60_000 });

  await page.getByRole('radio', { name: 'Never goes down' }).check();
  await addDirectionRule(page, 'A1');
  await addDirectionRule(page, 'C1');
  await page.getByRole('button', { name: 'Check rules' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview', exact: true })).toBeVisible({ timeout: 60_000 });

  const tiles = page.locator('.map-broken-tile');
  await expect(tiles).toHaveCount(2);

  for (const cell of ['A1', 'C1']) {
    const tile = page.locator(`.map-broken-tile[aria-label$="${cell}"]`);
    await expect(tile).toHaveCount(1);
    await tapCentre(page, tile.locator('svg.ghost-tile'));
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`${cell} should never go down`, { timeout: 10_000 });
    await page.getByRole('button', { name: 'Back to findings' }).click();
    await page.locator('.view-switch').getByRole('button', { name: 'Overview' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Overview', exact: true })).toBeVisible();
  }

  // Taps in the area both hit squares cover, below the ghosts and away from every Broken tile: each
  // goes to the nearer ghost. Viewbox points (20, 40) and (24, 40); ghost centres are (10, 9) and (32, 9).
  for (const [x, cell] of [
    [20, 'A1'],
    [24, 'C1'],
  ] as const) {
    const svg = page.locator('svg.map-svg').first();
    await svg.scrollIntoViewIfNeeded();
    const box = await svg.boundingBox();
    if (box === null) throw new Error('no bounding box');
    await page.touchscreen.tap(box.x + (x * box.width) / 42, box.y + (40 * box.height) / 56);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`${cell} should never go down`, { timeout: 10_000 });
    await page.getByRole('button', { name: 'Back to findings' }).click();
    await page.locator('.view-switch').getByRole('button', { name: 'Overview' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Overview', exact: true })).toBeVisible();
  }
});
