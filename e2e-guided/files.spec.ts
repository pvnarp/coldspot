import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  LONG_MS,
  dropZoneInput,
  formulaWorkbook,
  kindTile,
  macrosWorkbook,
  noFormulasWorkbook,
  overviewHeading,
  textFile,
  tooLargeFile,
} from './helpers';
import type { UploadFile } from './helpers';

// Drag and file problem tests (spec 3, task 24.4; requirements 3.2, 3.3, 4.1, 4.2, 4.3, 4.4, 4.6, 20.4).
//
// Method: the production build served by e2e/server.ts, Chromium only. Files are invented and made by
// the test in memory: a buffer of 10 MiB plus one byte named .xlsx, a .txt file, a workbook with a
// macro part (xl/vbaProject.bin, saved as .xlsm) and one formula, and a workbook with two typed numbers
// and no formula. The workbooks are built with the src/testing helpers, as e2e/ghost-overlap.spec.ts does.
//
// Drag: the Drop_Zone gets synthetic `dragenter`, `dragleave` and `drop` events whose `dataTransfer`
// is a real DataTransfer built in the page. A drag that carries a file shows the drag-over state
// (class `drop-zone-over`, text "Drop to open") and stays over while the drag enters a child element
// and the zone's own leave event comes first; it ends on the last leave. A drag that carries only text
// changes nothing. A drop of a real workbook opens it.
//
// File_Problems: each is shown with its text (the text of spec 1 unchanged, then the Suggested_Fix),
// the ARIA role alert, and one Heat_Button "Choose another file" inside the alert. The Macros_Warning is
// a notice and not a File_Problem: the workbook still loads, the warning shows on the Say_Screen and on
// the Overview with the sentence "Results cover the formulas only.", and it has no alert role.
//
// Limits: Chromium only. The drag events are synthetic: they show how the page reacts to the events,
// not how Chromium produces them from a real mouse drag. The over-limit file is zeros, so only the size
// check is exercised. The file picker is shown to open by a `filechooser` event; no file is chosen from it.

const TOO_LARGE = /^This file is 10\.00 MiB \(10[\s\u00a0\u202f,.]485[\s\u00a0\u202f,.]761 bytes\)\. The limit is 10 MiB \(10[\s\u00a0\u202f,.]485[\s\u00a0\u202f,.]760 bytes\)\. Save a smaller copy, or remove sheets you do not need, and open it again\.$/;
const WRONG_TYPE = 'Only .xlsx and .xlsm files can be opened. This file is .txt. Save the sheet as an .xlsx file and open that file.';
const NO_FORMULAS =
  'This workbook has no formulas, so there is nothing to check. Coldspot tests formulas. Open a sheet that calculates something, or try the sample.';
const MACROS = 'This file has macros. Coldspot does not run macros. Results cover the formulas only.';

interface Drag {
  handle: Awaited<ReturnType<Page['evaluateHandle']>>;
}

async function dragWithFile(page: Page): Promise<Drag> {
  const handle = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'sheet.xlsx'));
    return transfer;
  });
  return { handle };
}

async function dragWithText(page: Page): Promise<Drag> {
  const handle = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.setData('text/plain', 'just some text');
    return transfer;
  });
  return { handle };
}

async function dragWithWorkbook(page: Page, file: UploadFile): Promise<Drag> {
  const handle = await page.evaluateHandle(
    ({ name, bytes }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], name));
      return transfer;
    },
    { name: file.name, bytes: [...file.buffer] },
  );
  return { handle };
}

function zoneOf(page: Page): Locator {
  return page.getByTestId('drop-zone');
}

async function expectEmpty(page: Page): Promise<void> {
  await expect(zoneOf(page)).not.toHaveClass(/drop-zone-over/);
  await expect(zoneOf(page).getByText('Drop an .xlsx or .xlsm file here, or choose one')).toBeVisible();
}

async function expectOver(page: Page): Promise<void> {
  await expect(zoneOf(page)).toHaveClass(/drop-zone-over/);
  await expect(zoneOf(page).getByText('Drop to open', { exact: true })).toBeVisible();
}

test.describe('the Drop_Zone drag states', () => {
  test('a drag that carries a file shows the drag-over state and leaving ends it', async ({ page }) => {
    await page.goto('/');
    await expectEmpty(page);
    const backgroundOf = (): Promise<string> => zoneOf(page).evaluate((element) => getComputedStyle(element).backgroundColor);
    const before = await backgroundOf();
    const drag = await dragWithFile(page);
    await zoneOf(page).dispatchEvent('dragenter', { dataTransfer: drag.handle });
    await expectOver(page);
    // Criterion 3.2 Tint: the drag-over state changes the computed background (the transition is 0 or short, so poll).
    await expect.poll(backgroundOf, { message: 'the drag-over background differs from the empty one' }).not.toBe(before);
    await zoneOf(page).dispatchEvent('dragleave', { dataTransfer: drag.handle });
    await expectEmpty(page);
    await expect.poll(backgroundOf, { message: 'the background returns after the drag leaves' }).toBe(before);
  });

  test('the drag-over state stays steady while the drag moves over child elements', async ({ page }) => {
    await page.goto('/');
    const drag = await dragWithFile(page);
    const child = zoneOf(page).locator('.drop-zone-text');
    await zoneOf(page).dispatchEvent('dragenter', { dataTransfer: drag.handle });
    await expectOver(page);
    // The pointer moves into a child: the child's enter arrives first, then the zone's own leave.
    await child.dispatchEvent('dragenter', { dataTransfer: drag.handle });
    await zoneOf(page).dispatchEvent('dragleave', { dataTransfer: drag.handle });
    await expectOver(page);
    // And back out through the child: the last leave ends the state.
    await child.dispatchEvent('dragleave', { dataTransfer: drag.handle });
    await expectEmpty(page);
  });

  test('a drag with no file changes nothing', async ({ page }) => {
    await page.goto('/');
    const drag = await dragWithText(page);
    await zoneOf(page).dispatchEvent('dragenter', { dataTransfer: drag.handle });
    await expectEmpty(page);
    await zoneOf(page).dispatchEvent('dragover', { dataTransfer: drag.handle });
    await expectEmpty(page);
    await zoneOf(page).dispatchEvent('dragleave', { dataTransfer: drag.handle });
    await expectEmpty(page);
  });

  test('a drop of a workbook ends the drag-over state and opens the file', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    const over = await dragWithFile(page);
    await zoneOf(page).dispatchEvent('dragenter', { dataTransfer: over.handle });
    await expectOver(page);
    const drag = await dragWithWorkbook(page, formulaWorkbook('dropped.xlsx'));
    await zoneOf(page).dispatchEvent('drop', { dataTransfer: drag.handle });
    await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
  });
});

// The File_Problem on the Landing: text, role and one Heat_Button.
async function expectProblem(page: Page, text: string | RegExp): Promise<void> {
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).toHaveCount(1);
  if (typeof text === 'string') await expect(alert.locator('.file-problem-text')).toHaveText(text);
  else await expect(alert.locator('.file-problem-text')).toHaveText(text);
  // One Heat_Button inside the problem, named "Choose another file".
  const heat = alert.locator('[data-heat="true"]');
  await expect(heat).toHaveCount(1);
  await expect(heat).toHaveText('Choose another file');
  await expect(alert.getByRole('button')).toHaveCount(1);
}

test.describe('the File_Problems', () => {
  test('Too_Large: a file over 10 MiB', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await dropZoneInput(page).setInputFiles(tooLargeFile());
    await expectProblem(page, TOO_LARGE);
    // The problem is on the Landing: the headline and the Drop_Zone are still there.
    await expect(zoneOf(page)).toBeVisible();
    // The Heat_Button opens the file picker.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('alert').getByRole('button', { name: 'Choose another file', exact: true }).click();
    expect(await chooser).toBeTruthy();
  });

  test('Wrong_Type: a .txt file', async ({ page }) => {
    await page.goto('/');
    await dropZoneInput(page).setInputFiles(textFile());
    await expectProblem(page, WRONG_TYPE);
    // The problem names nothing of the file's name or content.
    await expect(page.getByRole('alert')).not.toContainText('notes');
    await expect(page.getByRole('alert')).not.toContainText('not a workbook');
  });

  test('No_Formulas: a workbook with cells and no formulas', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await dropZoneInput(page).setInputFiles(noFormulasWorkbook());
    await expect(page.getByRole('alert')).toBeVisible({ timeout: LONG_MS });
    await expectProblem(page, NO_FORMULAS);
    // Step 2 is unavailable for this workbook: no button for it in the Step_Track.
    const track = page.getByRole('navigation', { name: 'Steps' });
    await expect(track.getByRole('button', { name: /^2 Say what should hold/ })).toHaveCount(0);
    await expect(track.getByRole('button', { name: /^3 See what breaks/ })).toHaveCount(0);
  });

  test('Macros_Warning: a workbook with macros still loads and the notice shows on the Say_Screen and the Overview', async ({ page }) => {
    test.setTimeout(150_000);
    await page.goto('/');
    await dropZoneInput(page).setInputFiles(macrosWorkbook());
    await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });

    // The text, and its role: a notice, not an alert.
    const warning = page.locator('.macros-warning');
    await expect(warning).toHaveCount(1);
    await expect(warning).toHaveText(MACROS);
    expect(await warning.getAttribute('role')).toBeNull();
    await expect(page.getByRole('alert')).toHaveCount(0);

    // Its Heat_Button: the Say_Screen has none until a rule exists, then exactly one, "Check rules".
    await expect(page.locator('[data-heat="true"]')).toHaveCount(0);
    // Edited for D1: the kind is a tile, and only the chosen card shows.
    await kindTile(page, 'Never goes down').click();
    const card = page.locator('section.template-card[aria-label="Never goes down"]');
    await card.getByLabel('Watched cell', { exact: true }).fill('B1');
    await card.getByLabel('Input cell', { exact: true }).fill('A1');
    // Edited for 24.0d: "How far to test" starts closed, so it is opened first.
    await card.locator('details.adv > summary').click();
    await card.getByLabel('Try values for A1 smallest').fill('0');
    await card.getByLabel('Try values for A1 largest').fill('10');
    await card.getByLabel('Try values for A1 step').fill('1');
    await card.getByRole('button', { name: /^Add (another )?rule$/ }).click();
    const heat = page.locator('[data-heat="true"]');
    await expect(heat).toHaveCount(1);
    await expect(heat).toHaveText('Check rules');
    await expect(page.locator('.macros-warning')).toHaveText(MACROS);

    // The warning shows on the Overview as well, which still has one Heat_Button.
    await heat.click();
    await expect(page.locator('.screen-overview h1')).toBeVisible({ timeout: LONG_MS });
    await expect(page.locator('.macros-warning')).toHaveText(MACROS);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('[data-heat="true"]')).toHaveCount(1);
    expect(await overviewHeading(page).count()).toBeLessThanOrEqual(1);
  });
});
