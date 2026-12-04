import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { buildZip } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';

// Two broken cells close together on the Overview's map (spec 3, PR #99 review 2, P2; drawn by spec
// cold-read-design Requirement 32, item 4).
//
// Method: the production build served by e2e/server.ts in Chromium at 360 by 640 with touch. The test
// builds an invented one-sheet workbook in memory (A1 and C1 each fall to 0 when A2 passes 5 or 6; C4
// only makes the sheet 3 columns by 4 rows), uploads it, adds two "Never goes down" rules through the
// Say screen, checks them, and taps the centre of each ghost cell on the map. Each tap must open the
// Finding_Detail of that ghost's own rule. Two more taps land 8px below each ghost, inside its 44 by 44
// target (`.map i.gh::after`) and on the cell under it; each must open its own ghost's rule.
//
// Limits: Chromium only, two workbook shapes, taps at one viewport; it checks which rule opens, not colours.
//
// Adjacent ghosts (task 23.7): the second test puts ghosts at A1, B1 and A2, so A1 and B1 are side by
// side and A1 and A2 are one above the other, 3px apart. Their 44 by 44 targets overlap. The map
// resolves a tap from the pointer (`ghostForPress`): a tap on a ghost's own cell goes to that ghost,
// and a tap in the gap goes to the nearer one. The test taps inside each cell where the neighbour's
// target also lies, and in the gap on each side of the midpoint.

const WORKBOOK_ROWS =
  `<row r="1"><c r="A1"><f>IF(A2&gt;5,0,A2)</f></c><c r="C1"><f>IF(A2&gt;6,0,A2)</f></c></row>` +
  `<row r="2"><c r="A2"><v>3</v></c></row>` +
  `<row r="4"><c r="C4"><v>1</v></c></row>`;

function workbookBytes(): Buffer {
  return Buffer.from(buildZip(xlsxParts([{ name: 'Sheet1', xml: worksheetXml(WORKBOOK_ROWS) }])));
}

async function addDirectionRule(page: Page, watched: string, input = 'A2'): Promise<void> {
  const card = page.locator('section.template-card[aria-label="Never goes down"]');
  await card.getByLabel('Watched cell', { exact: true }).fill(watched);
  await card.getByLabel('Input cell', { exact: true }).fill(input);
  // Edited for 24.0d: "How far to test" starts closed, so it is opened first.
  await card.locator('details.adv > summary').click();
  await card.getByLabel(`Try values for ${input} smallest`).fill('0');
  await card.getByLabel(`Try values for ${input} largest`).fill('10');
  await card.getByLabel(`Try values for ${input} step`).fill('1');
  await card.getByRole('button', { name: /^Add (another )?rule$/ }).click();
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

  // Edited for D1 and J6 (spec cold-read-design, Requirement 33): the kind is a tile, not a radio.
  await page.locator('.screen-say .tpls .tpl').filter({ has: page.locator('b', { hasText: /^Never goes down$/ }) }).click();
  await addDirectionRule(page, 'A1');
  await addDirectionRule(page, 'C1');
  await page.getByRole('button', { name: 'Check rules' }).click();
  await expect(page.locator('.screen-overview h1')).toBeVisible({ timeout: 60_000 });

  const ghosts = page.locator('.map i.gh');
  await expect(ghosts).toHaveCount(2);

  for (const cell of ['A1', 'C1']) {
    const ghost = page.locator(`.map i.gh[aria-label*="${cell},"]`);
    await expect(ghost).toHaveCount(1);
    await tapCentre(page, ghost);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`${cell} should never go down`, { timeout: 10_000 });
    await page.getByRole('button', { name: 'Back to findings' }).click();
    await page.locator('.view-switch').getByRole('button', { name: 'Overview' }).click();
    await expect(page.locator('.screen-overview h1')).toBeVisible();
  }

  // Taps inside each ghost's 44 by 44 target but outside the 20 by 18 cell (below it, on the row of
  // cells under it): each goes to its own ghost, because the ghost paints above its neighbours.
  for (const cell of ['A1', 'C1']) {
    const ghost = page.locator(`.map i.gh[aria-label*="${cell},"]`);
    await ghost.scrollIntoViewIfNeeded();
    const box = await ghost.boundingBox();
    if (box === null) throw new Error('no bounding box');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height + 8);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`${cell} should never go down`, { timeout: 10_000 });
    await page.getByRole('button', { name: 'Back to findings' }).click();
    await page.locator('.view-switch').getByRole('button', { name: 'Overview' }).click();
    await expect(page.locator('.screen-overview h1')).toBeVisible();
  }
});

// Ghosts at A1, B1 and A2 (all read D5): A1 and B1 are side by side, A1 and A2 one above the other.
const ADJACENT_ROWS =
  `<row r="1"><c r="A1"><f>IF(D5&gt;5,0,D5)</f></c><c r="B1"><f>IF(D5&gt;6,0,D5)</f></c></row>` +
  `<row r="2"><c r="A2"><f>IF(D5&gt;7,0,D5)</f></c></row>` +
  `<row r="5"><c r="D5"><v>3</v></c></row>`;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(page: Page, cell: string): Promise<Box> {
  const ghost = page.locator(`.map i.gh[aria-label*="${cell},"]`);
  await expect(ghost).toHaveCount(1);
  await ghost.scrollIntoViewIfNeeded();
  const box = await ghost.boundingBox();
  if (box === null) throw new Error(`no bounding box for ${cell}`);
  return box;
}

async function tapOpens(page: Page, point: { x: number; y: number }, cell: string): Promise<void> {
  await page.touchscreen.tap(point.x, point.y);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`${cell} should never go down`, { timeout: 10_000 });
  await page.getByRole('button', { name: 'Back to findings' }).click();
  await page.locator('.view-switch').getByRole('button', { name: 'Overview' }).click();
  await expect(page.locator('.screen-overview h1')).toBeVisible();
}

test('a tap on adjacent ghosts opens the rule of the nearer one', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'adjacent.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(buildZip(xlsxParts([{ name: 'Sheet1', xml: worksheetXml(ADJACENT_ROWS) }]))),
  });
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold' })).toBeVisible({ timeout: 60_000 });
  await page.locator('.screen-say .tpls .tpl').filter({ has: page.locator('b', { hasText: /^Never goes down$/ }) }).click();
  for (const cell of ['A1', 'B1', 'A2']) await addDirectionRule(page, cell, 'D5');
  await page.getByRole('button', { name: 'Check rules' }).click();
  await expect(page.locator('.screen-overview h1')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.map i.gh')).toHaveCount(3);

  // Side by side: A1 and B1. Taps inside A1's right part and B1's left part, where the other ghost's
  // 44 by 44 target also lies (it used to go to the later ghost), and in the gap on each side of its middle.
  const sideBySide = async (): Promise<{ a: Box; b: Box }> => ({ a: await boxOf(page, 'A1'), b: await boxOf(page, 'B1') });
  {
    const { a, b } = await sideBySide();
    expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    await tapOpens(page, { x: a.x + a.width - 4, y: a.y + a.height / 2 }, 'A1');
  }
  {
    const { b } = await sideBySide();
    await tapOpens(page, { x: b.x + 4, y: b.y + b.height / 2 }, 'B1');
  }
  {
    const { a, b } = await sideBySide();
    const gapX = b.x - (a.x + a.width);
    expect(gapX).toBeGreaterThan(0);
    await tapOpens(page, { x: a.x + a.width + gapX * 0.25, y: a.y + a.height / 2 }, 'A1');
  }
  {
    const { a, b } = await sideBySide();
    const gapX = b.x - (a.x + a.width);
    await tapOpens(page, { x: a.x + a.width + gapX * 0.75, y: b.y + b.height / 2 }, 'B1');
  }

  // One above the other: A1 and A2.
  const stacked = async (): Promise<{ top: Box; bottom: Box }> => ({ top: await boxOf(page, 'A1'), bottom: await boxOf(page, 'A2') });
  {
    const { top, bottom } = await stacked();
    expect(bottom.y).toBeGreaterThan(top.y + top.height - 1);
    await tapOpens(page, { x: top.x + top.width / 2, y: top.y + top.height - 3 }, 'A1');
  }
  {
    const { bottom } = await stacked();
    await tapOpens(page, { x: bottom.x + bottom.width / 2, y: bottom.y + 3 }, 'A2');
  }
  {
    const { top, bottom } = await stacked();
    const gapY = bottom.y - (top.y + top.height);
    expect(gapY).toBeGreaterThan(0);
    await tapOpens(page, { x: top.x + top.width / 2, y: top.y + top.height + gapY * 0.25 }, 'A1');
  }
  {
    const { top, bottom } = await stacked();
    const gapY = bottom.y - (top.y + top.height);
    await tapOpens(page, { x: top.x + top.width / 2, y: top.y + top.height + gapY * 0.75 }, 'A2');
  }
});
