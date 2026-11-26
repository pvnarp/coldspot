import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ColdspotHarness } from '../e2e/harness';
import { HARNESS_PAGE_PATH } from '../e2e/server';
import { buildZip } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';

// Rules responsiveness test (task 28.2, requirements 6.6 and 20.4).
//
// An invented workbook of 5,000 formula rows that all feed one SUM cell is opened through the
// harness's real service (Import_Worker, then Engine_Worker) and the real App is mounted. Three
// Bounds rules on that SUM cell are added, each with a wide probe range and bounds of -1e30 and
// 1e30, so no scenario breaks a rule and each rule runs its whole Probe_Budget. "Check rules" is
// pressed and the Check runs with the real workers. The test waits for the button to leave the
// page (the Check has started), puts focus back on a text input outside the app's tree, and sends
// real key presses one after another until the button is back. Each press carries the browser's
// own timestamp from when the input reached the page (event.timeStamp). The page's listener
// records performance.now() minus that timestamp: the delay from dispatch to handling. A press
// counts as "during the Check" when the "Check rules" button was absent from the page at the
// moment the event was handled, because the Rules_Panel shows that button only while no Check runs.
//
// The test asserts that at least one press was handled during the Check, that every press handled
// during the Check was handled within 100 ms of its dispatch, and it records every measured delay
// and the Check duration as annotations. It states no other threshold.
//
// Limits: Chromium only. Event.timeStamp for a key press sent through the DevTools protocol is
// assumed to be taken when the browser received it; the test cannot check that, so the delay
// excludes any time the press waited before the browser stamped it. Presses are sent one at a
// time, each after the last was delivered, so the test samples the Check at the pace of the
// DevTools round trip, not at every moment. One workbook, one rule kind and one machine are
// covered. Whether the Check is "long" is shown only by the measured duration
// and the count of presses handled during it. The 100 ms bound is the requirement's, not a
// measured capability. Sample workbooks are not opened here. The workbook is invented test material.

const BOUND_MS = 100;
const ROWS = 5000;
const INPUT_ID = 'rules-responsiveness-probe';

function bigWorkbook(): Uint8Array {
  const rows: string[] = [`<row r="1"><c r="A1"><v>5</v></c><c r="B1"><f>SUM(A2:A${String(ROWS + 1)})</f></c></row>`];
  for (let row = 2; row <= ROWS + 1; row += 1) {
    rows.push(`<row r="${String(row)}"><c r="A${String(row)}"><f>$A$1*${String(row)}+1</f></c></row>`);
  }
  return buildZip(xlsxParts([{ name: 'Big', xml: worksheetXml(rows.join('')) }]));
}

interface PressRecord {
  readonly delayMs: number;
  readonly checking: boolean;
}

declare global {
  interface Window {
    rulesPressLog?: PressRecord[];
  }
}

async function fillByLabel(page: Page, label: string, value: string): Promise<void> {
  await page.getByRole('form', { name: 'New rule' }).getByLabel(label, { exact: true }).fill(value);
}

async function addBoundsRule(page: Page, max: string): Promise<void> {
  await page.getByRole('form', { name: 'New rule' }).getByRole('combobox').first().selectOption('bounds');
  await fillByLabel(page, 'Watched cell sheet', 'Big');
  await fillByLabel(page, 'Watched cell cell', 'B1');
  await fillByLabel(page, 'Lower value', '-1e30');
  await fillByLabel(page, 'Upper value', '1e30');
  await fillByLabel(page, 'Input 1 sheet', 'Big');
  await fillByLabel(page, 'Input 1 cells', 'A1');
  await fillByLabel(page, 'Input 1 probe min', '0');
  await fillByLabel(page, 'Input 1 probe max', max);
  await fillByLabel(page, 'Input 1 probe resolution', '1');
  await page.getByRole('button', { name: 'Add rule' }).click();
}

test.describe('rules check responsiveness', () => {
  test('key presses are handled within 100 ms of dispatch during a long Check', async ({ page }) => {
    test.setTimeout(300_000);
    const bytes = bigWorkbook();
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    await page.evaluate(() => {
      (window.coldspotHarness as ColdspotHarness).mountApp();
    });
    const state = await page.evaluate(
      ({ name, data }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, data),
      { name: 'rules-responsiveness.xlsx', data: [...bytes] },
    );
    expect(state.phase).toBe('ready');

    await expect(page.getByRole('button', { name: 'Add rule' })).toBeEnabled();
    await addBoundsRule(page, '1000000');
    await expect(page.locator('.rule-result')).toHaveCount(1);
    await addBoundsRule(page, '2000000');
    await expect(page.locator('.rule-result')).toHaveCount(2);
    await addBoundsRule(page, '3000000');
    await expect(page.locator('.rule-result')).toHaveCount(3);

    // A text input outside the app's tree. Its listener measures the delay from the browser's
    // timestamp of the event to the moment the page handled it.
    await page.evaluate((id) => {
      const log: PressRecord[] = [];
      window.rulesPressLog = log;
      const probe = document.createElement('input');
      probe.id = id;
      probe.type = 'text';
      probe.addEventListener('keydown', (event) => {
        const buttons = [...document.querySelectorAll('button')];
        const idle = buttons.some((button) => button.textContent.trim() === 'Check rules');
        log.push({ delayMs: performance.now() - event.timeStamp, checking: !idle });
      });
      document.body.appendChild(probe);
      probe.focus();
    }, INPUT_ID);

    const checkStart = Date.now();
    await page.getByRole('button', { name: 'Check rules' }).click();
    // The button leaves the page while the Check runs. Wait for that before pressing keys, so the
    // loop below cannot end on the button that was there before the click took effect.
    await expect(page.getByRole('button', { name: 'Check rules' })).toBeHidden();
    // The click moved focus to the button, which is gone now. Put it back on the probe input.
    await page.locator(`#${INPUT_ID}`).focus();
    let presses = 0;
    const pressDeadline = Date.now() + 240_000;
    while (Date.now() < pressDeadline) {
      await page.keyboard.press('a');
      presses += 1;
      if (await page.getByRole('button', { name: 'Check rules' }).isVisible()) break;
    }
    await expect(page.getByRole('button', { name: 'Check rules' })).toBeVisible({ timeout: 1_000 });
    const checkMs = Date.now() - checkStart;
    await expect(page.locator('.rule-result[data-status="none"]')).toHaveCount(0);

    const log = await page.evaluate(() => window.rulesPressLog ?? []);
    const during = log.filter((entry) => entry.checking);
    const delays = during.map((entry) => Math.round(entry.delayMs * 10) / 10);
    const worst = delays.length === 0 ? 'none' : String(Math.max(...delays));
    test.info().annotations.push({
      type: 'measured',
      description:
        `${String(log.length)} key presses handled, ${String(during.length)} during the Check, ` +
        `Check took about ${String(checkMs)} ms (wall clock from the click), worst delay ${worst} ms`,
    });
    test.info().annotations.push({ type: 'delays-ms', description: delays.join(', ') });
    const sorted = [...delays].sort((a, b) => a - b);
    const median = sorted.length === 0 ? 'none' : String(sorted[Math.floor(sorted.length / 2)]);
    const over = delays.filter((delay) => delay > BOUND_MS).length;
    // The measured values go to the runner's output, not the console (lint keeps console writes
    // to src/log/safeLog.ts). They are counts and times only, never cell values.
    process.stdout.write(`rules-responsiveness: ${String(presses)} presses sent, ${String(log.length)} handled\n`);
    process.stdout.write(
      `rules-responsiveness: ${String(during.length)} presses during the Check, median delay ${median} ms, ` +
        `worst delay ${worst} ms, ${String(over)} over ${String(BOUND_MS)} ms; Check about ${String(checkMs)} ms\n`,
    );

    expect(during.length, 'no key press was handled while the Check ran').toBeGreaterThanOrEqual(1);
    const slow = delays.filter((delay) => delay > BOUND_MS);
    expect(slow, `presses handled later than ${String(BOUND_MS)} ms after dispatch`).toEqual([]);
  });
});
