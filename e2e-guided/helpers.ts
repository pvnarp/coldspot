// Shared helpers of the Browser_Guided_Tests (spec 3, task group 24). Not a spec file: Playwright
// picks up only `*.spec.ts`.
//
// Everything here drives the production build served by e2e/server.ts. Workbooks are invented and
// built in memory with the src/testing helpers, as e2e/ghost-overlap.spec.ts does.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { buildZip } from '../src/testing/packageBuilder';
import type { PackagePart } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';
import { shippedWorkers } from '../e2e/server';

export const LONG_MS = 90_000;
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, '..', 'dist');

export interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export function overviewHeading(page: Page): Locator {
  return page.locator('.screen-overview h1'); // J2: the h1 is the verdict sentence
}

export function runSampleButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Run the sample', exact: true });
}

/** The Landing's Drop_Zone file input (the Landing may hold a second picker for a File_Problem). */
export function dropZoneInput(page: Page): Locator {
  return page.getByTestId('drop-zone').locator('input[type="file"]');
}

/** Presses "Run the sample" on the Landing and waits for the Overview. */
export async function runTheSample(page: Page): Promise<void> {
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
}

/** The page's own overflow, in CSS pixels: zero or less means no horizontal scrolling of the page. */
export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    return Math.max(root.scrollWidth - root.clientWidth, body.scrollWidth - root.clientWidth);
  });
}

export function rowsXml(cells: readonly (readonly [string, string])[]): string {
  // [address, inner xml of the cell], grouped by the row number in the address.
  const rows = new Map<number, string[]>();
  for (const [address, inner] of cells) {
    const row = Number(/\d+/.exec(address)?.[0] ?? '1');
    const list = rows.get(row) ?? [];
    list.push(`<c r="${address}">${inner}</c>`);
    rows.set(row, list);
  }
  return [...rows.entries()].map(([row, list]) => `<row r="${String(row)}">${list.join('')}</row>`).join('');
}

function workbookFile(name: string, cells: readonly (readonly [string, string])[], extra: readonly PackagePart[] = []): UploadFile {
  const parts = xlsxParts([{ name: 'Sheet1', xml: worksheetXml(rowsXml(cells)) }], { extra });
  return { name, mimeType: XLSX_MIME, buffer: Buffer.from(buildZip(parts)) };
}

/** An invented workbook with a typed number and a formula, so Step 2 opens. */
export function formulaWorkbook(name = 'revised.xlsx'): UploadFile {
  return workbookFile(name, [
    ['A1', '<v>2</v>'],
    ['B1', '<f>A1*2</f>'],
  ]);
}

/** An invented workbook with cells and no formulas (the No_Formulas problem). */
export function noFormulasWorkbook(): UploadFile {
  return workbookFile('no-formulas.xlsx', [
    ['A1', '<v>2</v>'],
    ['A2', '<v>3</v>'],
  ]);
}

/** The revised file of the recheck test: B1 falls to 0 when A1 passes 5, so a "Never goes down" rule on B1 breaks. */
export function breakingRevision(): UploadFile {
  return workbookFile('revised.xlsx', [
    ['A1', '<v>2</v>'],
    ['B1', '<f>IF(A1&gt;5,0,A1*2)</f>'],
  ]);
}

/** An invented workbook that carries a macro part, so spec 1 raises the macros notice. It has a formula. */
export function macrosWorkbook(): UploadFile {
  return workbookFile(
    'with-macros.xlsm',
    [
      ['A1', '<v>2</v>'],
      ['B1', '<f>A1*2</f>'],
    ],
    [{ name: 'xl/vbaProject.bin', text: 'invented macro part' }],
  );
}

function columnName(index: number): string {
  let name = '';
  let n = index;
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/**
 * An invented one-sheet workbook 40 columns wide (the map is then 560 units wide, more than a 360 pixel
 * viewport). A1 falls to 0 when A2 passes 5, so a "Never goes down" rule on A1 with input A2 breaks.
 */
export function wideWorkbook(): UploadFile {
  const cells: (readonly [string, string])[] = [
    ['A1', '<f>IF(A2&gt;5,0,A2)</f>'],
    ['A2', '<v>3</v>'],
  ];
  for (let column = 1; column <= 40; column += 1) cells.push([`${columnName(column)}4`, '<v>1</v>']);
  return workbookFile('wide.xlsx', cells);
}

/**
 * Holds every `run` message that the page posts to a worker until `releaseRuns` is called, so the
 * Checking_Screen stays on show while a test reads it. Add it before the first navigation. It wraps
 * `Worker.prototype.postMessage` and passes everything else on unchanged. The same wrapper technique
 * is used by e2e-rules/rules-no-network.spec.ts to read run requests.
 */
export async function holdRuns(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __holdRuns: boolean; __heldRuns: (() => void)[] };
    w.__holdRuns = false;
    w.__heldRuns = [];
    const original = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
      const message = args[0] as { type?: unknown } | null;
      const call = (): void => {
        original.apply(this, args);
      };
      if (w.__holdRuns && typeof message === 'object' && message !== null && message.type === 'run') {
        w.__heldRuns.push(call);
        return;
      }
      call();
    };
  });
}

/** Starts holding `run` messages (see holdRuns). */
export async function startHolding(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __holdRuns: boolean }).__holdRuns = true;
  });
}

/** Stops holding and sends the held messages on, so the Check ends. */
export async function releaseRuns(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __holdRuns: boolean; __heldRuns: (() => void)[] };
    w.__holdRuns = false;
    const held = w.__heldRuns.splice(0);
    for (const call of held) call();
  });
}

/**
 * Holds only each rule's Baseline_Run (a `run` message with no input assignment) once `startHoldingBaselines`
 * is called, one at a time through `releaseOneBaseline`, so the Checking_Screen stays on a known count of
 * finished rules. All other run messages pass at once. Add it before the first navigation.
 */
export async function holdBaselines(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __holdBaselines: boolean; __heldBaselines: (() => void)[] };
    w.__holdBaselines = false;
    w.__heldBaselines = [];
    const original = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
      const message = args[0] as { type?: unknown; request?: { inputs?: unknown } } | null;
      const call = (): void => {
        original.apply(this, args);
      };
      const inputs = typeof message === 'object' && message !== null ? message.request?.inputs : undefined;
      if (w.__holdBaselines && message?.type === 'run' && Array.isArray(inputs) && inputs.length === 0) {
        w.__heldBaselines.push(call);
        return;
      }
      call();
    };
  });
}

export async function startHoldingBaselines(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __holdBaselines: boolean }).__holdBaselines = true;
  });
}

export async function heldBaselines(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __heldBaselines: unknown[] }).__heldBaselines.length);
}

/** Sends the oldest held Baseline_Run on, so one rule's Check can go on. */
export async function releaseOneBaseline(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __heldBaselines: (() => void)[] };
    w.__heldBaselines.shift()?.();
  });
}

/** Stops holding Baseline_Runs and sends any held on. */
export async function releaseAllBaselines(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __holdBaselines: boolean; __heldBaselines: (() => void)[] };
    w.__holdBaselines = false;
    for (const call of w.__heldBaselines.splice(0)) call();
  });
}

/** An invented workbook with two formulas (B1 = A1*2, C1 = A1*3) on one typed input, so two rules can be added. */
export function twoFormulaWorkbook(): UploadFile {
  return workbookFile('two.xlsx', [
    ['A1', '<v>2</v>'],
    ['B1', '<f>A1*2</f>'],
    ['C1', '<f>A1*3</f>'],
  ]);
}

/**
 * An invented workbook with a volatile formula (C1, RAND), which spec 1 marks as cannot be tested, next
 * to a testable one (A1, which falls to 0 when A2 passes 5).
 */
export function volatileWorkbook(): UploadFile {
  return workbookFile('volatile.xlsx', [
    ['A1', '<f>IF(A2&gt;5,0,A2)</f>'],
    ['C1', '<f>RAND()</f>'],
    ['A2', '<v>3</v>'],
  ]);
}

/** The kind tile of the Say_Screen named `label` (D1). */
export function kindTile(page: Page, label: string): Locator {
  return page.locator('.screen-say .tpls .tpl').filter({ has: page.locator('b', { hasText: new RegExp(`^${label}$`) }) });
}

/** On the Say_Screen at 360 or wider: adds a "Never goes down" rule for `watched` with `input` tried from 0 to 10. */
export async function addDirectionRule(page: Page, watched: string, input: string): Promise<void> {
  // Edited for D1 (spec cold-read-design, Requirement 33): the kinds are tiles at every width and only
  // the chosen kind's card shows, so the tile is pressed first.
  await kindTile(page, 'Never goes down').click();
  const card = page.locator('section.template-card[aria-label="Never goes down"]');
  await card.getByLabel('Watched cell', { exact: true }).fill(watched);
  await card.getByLabel('Input cell', { exact: true }).fill(input);
  // Edited for 24.0d (Requirement 36, criterion 4): "How far to test" starts closed, so it is opened first.
  const advanced = card.locator('details.adv');
  if (!(await advanced.evaluate((el) => (el as HTMLDetailsElement).open))) await advanced.locator('summary').click();
  await card.getByLabel(`Try values for ${input} smallest`).fill('0');
  await card.getByLabel(`Try values for ${input} largest`).fill('10');
  await card.getByLabel(`Try values for ${input} step`).fill('1');
  await card.getByRole('button', { name: /^Add (another )?rule$/ }).click();
  await expect(page.getByText(`${watched} should never go down`).first()).toBeVisible();
}

/** A buffer one byte over the 10 MiB limit, named .xlsx. The service rejects it by size. */
export function tooLargeFile(): UploadFile {
  return { name: 'too-big.xlsx', mimeType: XLSX_MIME, buffer: Buffer.alloc(10 * 1024 * 1024 + 1) };
}

/** A file with the wrong extension. */
export function textFile(): UploadFile {
  return { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a workbook') };
}

// The request allow list of the production app. It starts from spec 1's list (e2e/no-network.spec.ts
// and e2e/sample-and-responsiveness.spec.ts): the page, the scripts and stylesheets the built
// `dist/index.html` names with their static imports, the two shipped worker scripts, and the sample
// request after a user action. Spec 3 adds `/fonts/*.woff2` and the four icon paths, by path only: the
// origin rule is not widened.
export const ICON_PATHS: readonly string[] = ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/og-image.png'];
export const HERO_SAMPLE_PATH = '/samples/commission-ai-built.xlsx';

function pageFilePaths(): Set<string> {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const queue = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1] ?? '');
  const found = new Set<string>(['/']);
  while (queue.length > 0) {
    const path = queue.shift() ?? '';
    if (found.has(path)) continue;
    // Icons are checked by their own list below, so they are not part of the bundle walk.
    if (ICON_PATHS.includes(path)) continue;
    found.add(path);
    if (!path.endsWith('.js')) continue;
    const code = readFileSync(join(DIST, path), 'utf8');
    for (const match of code.matchAll(/\b(?:import|from)\s*["'](\.{1,2}\/[^"']+\.js)["']/g)) {
      queue.push(new URL(match[1] ?? '', `http://h.invalid${path}`).pathname);
    }
  }
  const workers = shippedWorkers(DIST);
  found.add(workers.engine);
  found.add(workers.import);
  return found;
}

export interface AllowedRequests {
  /** True when the request is a same-origin GET with no body to a page file, a font or an icon path. */
  isPageFile(entry: { url: string; method: string; postData: string | null }, appOrigin: string): boolean;
  paths: ReadonlySet<string>;
}

export function allowedRequests(): AllowedRequests {
  const paths = pageFilePaths();
  return {
    paths,
    isPageFile(entry, appOrigin): boolean {
      const url = new URL(entry.url);
      if (url.origin !== appOrigin || entry.method !== 'GET' || entry.postData !== null) return false;
      // By path only: a query string or a fragment is not part of an allowed file.
      if (url.search !== '' || url.hash !== '') return false;
      return paths.has(url.pathname) || ICON_PATHS.includes(url.pathname) || /^\/fonts\/[A-Za-z0-9_.-]+\.woff2$/.test(url.pathname);
    },
  };
}

/** All Screens that a test can reach in turn, used by the layout and CSP specs. */
export type ScreenVisit = (name: string) => Promise<void>;

/**
 * Walks every Screen of Steps 1 to 3 once and calls `visit(name)` on each, with the Screen shown. The
 * Loading and Checking_Screen states are caught while they show (a delayed sample request holds the
 * Loading state; the Checking_Screen is caught by waiting for its heading right after the press).
 */
export async function walkScreens(page: Page, visit: ScreenVisit): Promise<void> {
  await holdRuns(page);
  await page.goto('/');
  await expect(runSampleButton(page)).toBeVisible();
  await visit('landing');

  // File_Problem on the Landing.
  await dropZoneInput(page).setInputFiles(textFile());
  await expect(page.getByRole('alert')).toBeVisible();
  await visit('file-problem');

  // Edited for 24.5 (Requirement 36, criterion 10): while a file problem shows, the second drop zone and
  // the samples link are hidden, so the walk goes on from a fresh Landing.
  await page.goto('/');
  await expect(runSampleButton(page)).toBeVisible();

  // Loading: hold the sample request until the Loading text has been seen.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/samples/commission-correct.xlsx', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
  await page.getByRole('button', { name: 'Correct commission sheet', exact: true }).click();
  await expect(page.getByText('Opening the sample')).toBeVisible();
  await visit('loading');
  release();
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
  await page.unroute('**/samples/commission-correct.xlsx');
  await visit('say');

  // Fix_Screen: "Add rule" on an empty card fails the binding check.
  await page.getByRole('button', { name: /^Add (another )?rule$/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'This rule needs a fix', exact: true })).toBeVisible();
  await visit('fix');

  // Checking_Screen, Overview, Results_View, Finding_Detail: the hero sample, from the Landing.
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: /^1 Open a sheet/ }).click();
  await startHolding(page);
  await runSampleButton(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Checking your rules', exact: true })).toBeVisible({ timeout: LONG_MS });
  await visit('checking');
  await releaseRuns(page);
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
  await visit('overview');
  await page.locator('.view-switch').getByRole('button', { name: 'Findings', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Findings', exact: true })).toBeVisible();
  await visit('results');
  await page.getByRole('button', { name: 'See why' }).first().click();
  await expect(page.getByRole('button', { name: 'Copy the breaking input', exact: true })).toBeVisible();
  await visit('detail');

  // All_Clear_State: the clean copy of the planted sheet.
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: /^1 Open a sheet/ }).click();
  await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
  await page.getByRole('button', { name: 'Planted pair: clean copy', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
  await page.getByRole('button', { name: 'Check rules', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'All clear', exact: true })).toBeVisible({ timeout: LONG_MS });
  await visit('all-clear');
}
