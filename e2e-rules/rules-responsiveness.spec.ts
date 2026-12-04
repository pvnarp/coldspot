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
// pressed and the Check runs with the real workers. Focus goes back to a text input outside the
// app's tree, and real key presses are sent one after another until the Check has ended.
//
// When the Check starts and ends is recorded in the page, independently of any Playwright poll: a
// MutationObserver stamps performance.now() when the "Check rules" button leaves the page (the
// Rules_Panel shows it only while no Check runs) and when it comes back. Each press records the
// browser's own timestamp of the event (event.timeStamp, its dispatch) and performance.now() when
// the listener ran. A press is "during the Check" when it was dispatched between those two stamps,
// whenever it was handled, so a press that waited through a stall crossing the end of the Check
// still counts (PR #68 review round 1, blocking 3). The press loop does not wait on a visibility
// poll between presses: a page-side wait for the end stamp runs beside it.
//
// The test asserts that every press sent was handled, that at least one was dispatched during the
// Check, that every press dispatched during the Check was handled within 100 ms of its dispatch
// (unrounded), and that all three rules end Holds with their full tried count, so a Check that
// ends early or tries fewer scenarios cannot pass (PR #68 review round 1, should fix 2). It records
// the measured delays and the Check duration as annotations and states no other threshold.
//
// Limits: Chromium only. Event.timeStamp for a key press sent through the DevTools protocol is
// assumed to be taken when the browser received it; the test cannot check that, so the delay
// excludes any time the press waited before the browser stamped it. Presses are sent one at a
// time, each after the last was delivered, so the test samples the Check at the pace of the
// DevTools round trip, not at every moment. The end stamp is taken in a microtask after the DOM
// change, so a stall in the same task (for example in a layout effect) moves the end stamp later
// and its presses count as during the Check. One workbook, one rule kind and one machine are
// covered. Whether the Check is "long" is shown only by the measured duration and the count of
// presses during it. The 100 ms bound is the requirement's, not a measured capability. Sample
// workbooks are not opened here. The workbook is invented test material.

const BOUND_MS = 100;
// Each rule's space is larger than the Probe_Budget of 2,000, so it tries 2,000 probes plus the
// Baseline_Run (requirements.md, Probe_Budget). The Holds sentence groups the count as "2,001".
const FULL_TRIED = '2,001';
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
  /** event.timeStamp: when the browser stamped the press (its dispatch), page time. */
  readonly dispatchedAt: number;
  /** performance.now() when the listener ran, page time. */
  readonly handledAt: number;
}

interface CheckWindow {
  /** performance.now() when the "Check rules" button left the page, or null. */
  start: number | null;
  /** performance.now() when it came back after the start, or null. */
  end: number | null;
}

declare global {
  interface Window {
    rulesPressLog?: PressRecord[];
    rulesCheckWindow?: CheckWindow;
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
  await page.getByRole('button', { name: /^Add (another )?rule$/ }).click();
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

    await expect(page.getByRole('button', { name: /^Add (another )?rule$/ })).toBeEnabled();
    await addBoundsRule(page, '1000000');
    await expect(page.locator('.rule-result')).toHaveCount(1);
    await addBoundsRule(page, '2000000');
    await expect(page.locator('.rule-result')).toHaveCount(2);
    await addBoundsRule(page, '3000000');
    await expect(page.locator('.rule-result')).toHaveCount(3);

    // A text input outside the app's tree, and the page-side stamps of the Check's start and end.
    await page.evaluate((id) => {
      const log: PressRecord[] = [];
      window.rulesPressLog = log;
      const span: CheckWindow = { start: null, end: null };
      window.rulesCheckWindow = span;
      const idle = (): boolean =>
        [...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Check rules');
      new MutationObserver(() => {
        const now = performance.now();
        if (span.start === null) {
          if (!idle()) span.start = now;
        } else if (span.end === null && idle()) {
          span.end = now;
        }
      }).observe(document.body, { childList: true, subtree: true });
      const probe = document.createElement('input');
      probe.id = id;
      probe.type = 'text';
      probe.addEventListener('keydown', (event) => {
        log.push({ dispatchedAt: event.timeStamp, handledAt: performance.now() });
      });
      document.body.appendChild(probe);
      probe.focus();
    }, INPUT_ID);

    const checkStart = Date.now();
    await page.getByRole('button', { name: 'Check rules' }).click();
    // The button leaves the page while the Check runs. Wait for the page's start stamp before
    // pressing keys, so the loop below cannot end on the button that was there before the click.
    await page.waitForFunction(() => window.rulesCheckWindow?.start !== null, undefined, { timeout: 10_000 });
    // The click moved focus to the button, which is gone now. Put it back on the probe input.
    await page.locator(`#${INPUT_ID}`).focus();
    // The end of the Check is watched in the page, beside the press loop, so the loop never waits
    // on a poll between presses (PR #68 review round 1, blocking 3).
    let ended = false;
    const endWatch = page
      .waitForFunction(() => window.rulesCheckWindow?.end !== null, undefined, { timeout: 240_000, polling: 20 })
      .then(() => {
        ended = true;
      });
    let presses = 0;
    const pressDeadline = Date.now() + 240_000;
    while (!ended && Date.now() < pressDeadline) {
      await page.keyboard.press('a');
      presses += 1;
    }
    await endWatch;
    const checkMs = Date.now() - checkStart;
    await expect(page.getByRole('button', { name: 'Check rules' })).toBeVisible({ timeout: 1_000 });

    // Every press sent was handled: none was lost or left out of the log.
    await expect.poll(() => page.evaluate(() => window.rulesPressLog?.length ?? 0)).toBe(presses);
    const log = await page.evaluate(() => window.rulesPressLog ?? []);
    const span = await page.evaluate(() => window.rulesCheckWindow ?? { start: null, end: null });
    expect(span.start, 'the page stamped the start of the Check').not.toBeNull();
    expect(span.end, 'the page stamped the end of the Check').not.toBeNull();
    const startAt = span.start ?? 0;
    const endAt = span.end ?? 0;
    // A press is during the Check by its dispatch, not by when it was handled.
    const during = log.filter((entry) => entry.dispatchedAt >= startAt && entry.dispatchedAt <= endAt);
    const delays = during.map((entry) => entry.handledAt - entry.dispatchedAt);
    const shown = (ms: number): string => String(Math.round(ms * 10) / 10);
    // The largest delay is read from the sorted copy, not Math.max(...delays): spreading one argument
    // per press throws a RangeError past the engine's argument limit (200,000 values in the
    // container's Node), which a long run can reach (PR #68 review round 2, should fix 2).
    const sorted = [...delays].sort((a, b) => a - b);
    const worst = sorted.length === 0 ? 'none' : shown(sorted[sorted.length - 1] ?? 0);
    test.info().annotations.push({
      type: 'measured',
      description:
        `${String(log.length)} key presses handled, ${String(during.length)} dispatched during the Check, ` +
        `Check took about ${String(checkMs)} ms (wall clock from the click), ` +
        `${shown(endAt - startAt)} ms between the page's start and end stamps, worst delay ${worst} ms`,
    });
    test.info().annotations.push({ type: 'delays-ms', description: delays.map(shown).join(', ') });
    const median = sorted.length === 0 ? 'none' : shown(sorted[Math.floor(sorted.length / 2)] ?? 0);
    const slow = delays.filter((delay) => delay > BOUND_MS);
    // The measured values go to the runner's output, not the console (lint keeps console writes
    // to src/log/safeLog.ts). They are counts and times only, never cell values.
    process.stdout.write(`rules-responsiveness: ${String(presses)} presses sent, ${String(log.length)} handled\n`);
    process.stdout.write(
      `rules-responsiveness: ${String(during.length)} presses dispatched during the Check, median delay ${median} ms, ` +
        `worst delay ${worst} ms, ${String(slow.length)} over ${String(BOUND_MS)} ms; ` +
        `Check about ${String(checkMs)} ms, ${shown(endAt - startAt)} ms between the page stamps\n`,
    );

    // The workload: all three rules hold with their full tried count (PR #68 review round 1,
    // should fix 2).
    const results = page.locator('.rule-result');
    await expect(results).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      const result = results.nth(i);
      await expect(result).toHaveAttribute('data-status', 'holds');
      await expect(result).toContainText(`Coldspot tried ${FULL_TRIED} scenarios`);
    }

    expect(during.length, 'no key press was dispatched while the Check ran').toBeGreaterThanOrEqual(1);
    expect(
      slow.map(shown),
      `presses dispatched during the Check and handled later than ${String(BOUND_MS)} ms after dispatch`,
    ).toEqual([]);
  });
});
