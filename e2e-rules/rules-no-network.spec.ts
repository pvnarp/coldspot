import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ColdspotHarness } from '../e2e/harness';
import { APP_ORIGIN, markerWorkbook, recordRequests } from '../e2e/fixtures';
import type { RecordedRequest } from '../e2e/fixtures';
import { HARNESS_PAGE_PATH, HARNESS_PREFIX, shippedWorkers } from '../e2e/server';

// Rules request-observing test (task 28.1, requirements 17.2, 17.6 and 20.4).
//
// The marker workbook of spec 1 is opened through the harness's real service (Import_Worker, then
// Engine_Worker), the real App is mounted, and three rules whose parameters hold marker strings are
// added through the Rule_Editor: a valid Direction rule, a Direction rule that names a marked sheet
// and cell that do not exist (so it is Not_Run), and a Bounds rule over the marked sheet. The
// "Check rules" button is pressed and the Check runs with the real workers.
//
// The permitted set is exact and does not come from this run's own requests (PR #68 review round
// 1, blocking 1): the harness page, the scripts and stylesheets the built harness page names and
// their static imports, and the two worker scripts the shipped app entry in `dist/` names, derived
// from the files the way spec 1's `e2e/no-network.spec.ts` derives them. Every request from the
// page and from both workers must be a same-origin GET with no body to a URL in that set. The first
// request is the harness page navigation, and from the moment opening begins the only requests are
// the two worker script loads, so nothing made at workbook readiness, while adding the rules, during
// the Check or in a one second window after the last result can hide among startup traffic (round
// 1, blocking 1 and should fix 1; round 2, should fix 1).
//
// The Check must be real (round 1, blocking 2; round 2, blocking 1): the three statuses are Holds,
// Not run and Holds, in order, and each valid rule ran its own probes after the click. The run
// requests are seen by a test-only wrapper of `Worker.prototype.postMessage`, added before the page
// loads, that keeps a JSON copy of each message and passes it on unchanged. Each one is matched by
// id to the engine answer the harness recorded. For this fixture they form exactly two groups of 11
// answered `ran`, each the Baseline_Run and then A1 at the ten other values from 0 to 10, all
// watching A3. The click time comes from a capture listener on the button.
//
// No URL, header name, header value or body holds a marker. One control checks that a marker in a
// request header name is found, so an empty result can fail. The plain rule parameters (cell
// addresses and bounds) need no search of their own: no request but the two worker loads is
// allowed after opening begins.
//
// Limits: Chromium only. The recorder listens on the page and the browser context, and a request
// that neither reports cannot be seen. The post-result window is one second; a request scheduled
// later than that is not observed. One marker workbook and three rules are covered, not every rule
// kind or every code path. Sample workbooks are not opened here. The pinned run counts belong to
// this fixture and today's probe plan: a change to either changes them. The run groups are split at
// each Baseline_Run, so they show that two separate runs of probes happened, not which rule sent
// which group.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, '..', 'dist');
// The harness output folder of e2e/server.ts, as spec 1's no-network test names it.
const HARNESS_OUT = join(HERE, '..', 'node_modules', '.cache', 'coldspot-e2e');
// How long requests are still recorded after the last rule result shows (should fix 1).
const AFTER_RESULT_WINDOW_MS = 1000;

// The harness-build paths the harness page needs to start: each module script and stylesheet the
// built harness.html names, and the static imports of those scripts, followed transitively. The same
// derivation as spec 1's `e2e/no-network.spec.ts`; that file is a spec file, so it is not imported.
function harnessBootstrapPaths(): string[] {
  const html = readFileSync(join(HARNESS_OUT, 'harness.html'), 'utf8');
  const queue = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((match) => match[1] ?? '');
  const found = new Set<string>();
  while (queue.length > 0) {
    const path = queue.shift() ?? '';
    if (!path.startsWith(HARNESS_PREFIX)) throw new Error(`The harness page loads ${path}, outside ${HARNESS_PREFIX}.`);
    if (/\.worker-[^/]+\.js$/.test(path)) throw new Error(`The harness page loads a worker copy, ${path}.`);
    if (found.has(path)) continue;
    found.add(path);
    if (!path.endsWith('.js')) continue;
    const code = readFileSync(join(HARNESS_OUT, path.slice(HARNESS_PREFIX.length)), 'utf8');
    for (const match of code.matchAll(/\b(?:import|from)\s*["'](\.{1,2}\/[^"']+\.js)["']/g)) {
      queue.push(new URL(match[1] ?? '', `http://h.invalid${path}`).pathname);
    }
  }
  return [...found];
}

function permittedUrls(workers: { engine: string; import: string }): Set<string> {
  const urls = new Set<string>([`${APP_ORIGIN}${HARNESS_PAGE_PATH}`, workers.engine, workers.import]);
  for (const path of harnessBootstrapPaths()) urls.add(`${APP_ORIGIN}${path}`);
  return urls;
}

function isPermitted(entry: RecordedRequest, permitted: ReadonlySet<string>): boolean {
  return (
    new URL(entry.url).origin === APP_ORIGIN && entry.method === 'GET' && entry.postData === null && permitted.has(entry.url)
  );
}

interface PostedMessage {
  readonly at: number;
  readonly data: unknown;
}

interface PostedLog {
  __rulesPosted?: PostedMessage[];
}

interface ClickLog {
  __rulesClickedAt?: number;
}

interface RunMessage {
  readonly id: number;
  readonly type: 'run';
  readonly request: {
    readonly inputs: readonly { readonly sheet: string; readonly address: string; readonly value: unknown }[];
    readonly outputs: readonly { readonly sheet: string; readonly address: string }[];
  };
}

function isRunMessage(data: unknown): data is RunMessage {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  const request = record['request'];
  return (
    record['type'] === 'run' &&
    typeof record['id'] === 'number' &&
    typeof request === 'object' &&
    request !== null &&
    Array.isArray((request as Record<string, unknown>)['inputs']) &&
    Array.isArray((request as Record<string, unknown>)['outputs'])
  );
}

// One run request the page posted after the click, with the type of the engine answer that carries
// its id (PR #68 review round 2, blocking 1).
interface AnsweredRun {
  readonly id: number;
  readonly inputs: string;
  readonly outputs: string;
  readonly answer: string | null;
}

// Splits the runs into one group per rule: each rule's checking starts with its Baseline_Run, the
// run with no input assignment.
function groupsByBaseline(runs: readonly AnsweredRun[]): AnsweredRun[][] {
  const groups: AnsweredRun[][] = [];
  for (const run of runs) {
    if (run.inputs === '' || groups.length === 0) groups.push([]);
    groups[groups.length - 1]?.push(run);
  }
  return groups;
}

async function fillByLabel(page: Page, label: string, value: string): Promise<void> {
  await page.getByRole('form', { name: 'New rule' }).getByLabel(label, { exact: true }).fill(value);
}

test.describe('rules check makes no network request', () => {
  test('adding rules with marker parameters and running a Check sends no marker and no unlisted request', async ({ page }) => {
    const workbook = markerWorkbook('rulesnonet1');
    const paths = shippedWorkers(DIST);
    const workers = { engine: `${APP_ORIGIN}${paths.engine}`, import: `${APP_ORIGIN}${paths.import}` };
    const permitted = permittedUrls(workers);

    // A JSON copy of every message posted to a worker, with its time (blocking 2).
    await page.addInitScript(() => {
      const posted: { at: number; data: unknown }[] = [];
      (window as unknown as { __rulesPosted: typeof posted }).__rulesPosted = posted;
      const original = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
        let copy: unknown;
        try {
          copy = JSON.parse(JSON.stringify(args[0])) as unknown;
        } catch {
          copy = null;
        }
        posted.push({ at: performance.now(), data: copy });
        (original as (...rest: unknown[]) => void).apply(this, args);
      } as typeof original;
    });

    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');

    await page.evaluate(() => {
      (window.coldspotHarness as ColdspotHarness).mountApp();
    });
    // Startup ends here. The initial navigation was recorded, and from the moment opening begins the
    // only requests allowed are the two worker script loads (PR #68 review round 2, should fix 1).
    await recorder.settle();
    const startup = recorder.all();
    expect(startup[0]?.url).toBe(`${APP_ORIGIN}${HARNESS_PAGE_PATH}`);
    expect(startup[0]?.resourceType).toBe('document');
    const startupCount = startup.length;
    const state = await page.evaluate(
      ({ name, bytes }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, bytes),
      { name: workbook.fileName, bytes: [...workbook.bytes] },
    );
    expect(state.phase).toBe('ready');


    // Rule 1: valid. Changing A1 from 0 to 10 changes A3 (A1 times 2), so Direction holds.
    await expect(page.getByRole('button', { name: /^Add (another )?rule$/ })).toBeEnabled();
    await fillByLabel(page, 'Input cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Input cell cell', 'A1');
    await fillByLabel(page, 'Input cell probe min', '0');
    await fillByLabel(page, 'Input cell probe max', '10');
    await fillByLabel(page, 'Input cell probe resolution', '1');
    await fillByLabel(page, 'Watched cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Watched cell cell', 'A3');
    await page.getByRole('button', { name: /^Add (another )?rule$/ }).click();
    await expect(page.locator('.rule-result')).toHaveCount(1);

    // Rule 2: parameters hold markers that name nothing in the workbook.
    await fillByLabel(page, 'Input cell sheet', `${workbook.marker}_NoSheet`);
    await fillByLabel(page, 'Input cell cell', `${workbook.marker}_X1`);
    await fillByLabel(page, 'Input cell probe min', '0');
    await fillByLabel(page, 'Input cell probe max', '10');
    await fillByLabel(page, 'Input cell probe resolution', '1');
    await fillByLabel(page, 'Watched cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Watched cell cell', `${workbook.marker}_Y1`);
    await page.getByRole('button', { name: /^Add (another )?rule$/ }).click();
    await expect(page.locator('.rule-result')).toHaveCount(2);

    // Rule 3: a Bounds rule over the marked sheet.
    await page.getByRole('form', { name: 'New rule' }).getByRole('combobox').first().selectOption('bounds');
    await fillByLabel(page, 'Watched cell sheet', workbook.sheetName);
    await fillByLabel(page, 'Watched cell cell', 'A3');
    await fillByLabel(page, 'Lower value', '-1000');
    await fillByLabel(page, 'Upper value', '1000');
    await fillByLabel(page, 'Input 1 sheet', workbook.sheetName);
    await fillByLabel(page, 'Input 1 cells', 'A1');
    await fillByLabel(page, 'Input 1 probe min', '0');
    await fillByLabel(page, 'Input 1 probe max', '10');
    await fillByLabel(page, 'Input 1 probe resolution', '1');
    await page.getByRole('button', { name: /^Add (another )?rule$/ }).click();
    await expect(page.locator('.rule-result')).toHaveCount(3);

    // The click time is stamped by a capture listener on the button itself, so it is the moment the
    // click reaches the page, not a moment before Playwright starts it (PR #68 review round 2,
    // blocking 1).
    const checkButton = page.getByRole('button', { name: 'Check rules' });
    await checkButton.evaluate((button) => {
      button.addEventListener(
        'click',
        () => {
          (window as unknown as ClickLog).__rulesClickedAt = performance.now();
        },
        { capture: true, once: true },
      );
    });
    await checkButton.click();
    // The Check is done when the button is back; the statuses are exact and in order (blocking 2).
    await expect(page.getByRole('button', { name: 'Check rules' })).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() => page.locator('.rule-result').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-status'))))
      .toEqual(['holds', 'notRun', 'holds']);
    const stamped = await page.evaluate(() => (window as unknown as ClickLog).__rulesClickedAt ?? null);
    if (stamped === null) throw new Error('the capture listener on Check rules did not stamp the click');
    const clickedAt = stamped;

    // Keep recording for a window after the last result (should fix 1).
    await page.waitForTimeout(AFTER_RESULT_WINDOW_MS);
    await recorder.settle();
    const requests = recorder.all();
    expect(requests.filter((entry) => !entry.headersComplete).map((entry) => entry.url)).toEqual([]);

    // Every request is a same-origin bodyless GET to a permitted URL (blocking 1).
    expect(requests.filter((entry) => !isPermitted(entry, permitted)).map((entry) => `${entry.method} ${entry.url}`)).toEqual([]);
    // From the moment opening began, through the rules, the Check and the window, the only requests
    // are the two worker script loads (PR #68 review round 2, should fix 1).
    const sinceOpening = requests.slice(startupCount);
    expect(sinceOpening.map((entry) => `${entry.method} ${entry.url}`).sort()).toEqual(
      [`GET ${workers.engine}`, `GET ${workers.import}`].sort(),
    );

    // Each valid rule ran its own probes after the click: every posted run is matched to the engine
    // answer carrying its id, and the runs form one group per valid rule (PR #68 review round 2,
    // blocking 1).
    const posted = await page.evaluate(() => (window as unknown as PostedLog).__rulesPosted ?? []);
    const replies = await page.evaluate(() =>
      (window.coldspotHarness as ColdspotHarness).workerReplies.filter((reply) => reply.worker === 'engine').map((reply) => reply.data),
    );
    const answerTypes = new Map<number, string | null>();
    for (const data of replies) {
      if (typeof data !== 'object' || data === null) continue;
      const record = data as Record<string, unknown>;
      const id = record['id'];
      const type = record['type'];
      if (typeof id === 'number') answerTypes.set(id, typeof type === 'string' ? type : null);
    }
    const runs: AnsweredRun[] = posted
      .filter((message) => message.at >= clickedAt)
      .map((message) => message.data)
      .filter(isRunMessage)
      .map((message) => ({
        id: message.id,
        inputs: message.request.inputs.map((input) => `${input.sheet}!${input.address}=${String(input.value)}`).join(','),
        outputs: message.request.outputs.map((output) => `${output.sheet}!${output.address}`).join(','),
        answer: answerTypes.get(message.id) ?? null,
      }));
    // Observed on this fixture: 22 runs in two groups of 11, one for Direction and one for Bounds, in
    // the order the rules were added. Each group is the Baseline_Run (A1 at its load value 5) and then
    // A1 at the other ten values from 0 to 10, in an order the check picks. Invalid rules run nothing.
    const markedOutput = `${workbook.sheetName}!A3`;
    const probeValues = [0, 1, 2, 3, 4, 6, 7, 8, 9, 10].map((value) => `${workbook.sheetName}!A1=${value}`).sort();
    expect(new Set(runs.map((run) => run.id)).size, 'run request ids are distinct').toBe(runs.length);
    expect(runs.filter((run) => run.answer !== 'ran').map((run) => `${run.id} ${run.answer}`), 'runs not answered ran').toEqual([]);
    expect(runs.filter((run) => run.outputs !== markedOutput).map((run) => run.outputs), 'runs not watching A3').toEqual([]);
    const groups = groupsByBaseline(runs);
    expect(groups.map((group) => group.length), 'runs per valid rule').toEqual([11, 11]);
    for (const group of groups) {
      expect(group[0]?.inputs, 'each group starts with the Baseline_Run').toBe('');
      expect(group.slice(1).map((run) => run.inputs).sort()).toEqual(probeValues);
    }
    // The harness's own record of the engine traffic agrees: the same requests, all answered ran.
    const engineRuns = await page.evaluate((after) => {
      const records = (window.coldspotHarness as ColdspotHarness).workerRequests;
      return records
        .filter((entry) => entry.worker === 'engine' && entry.type === 'run' && entry.postedAt >= after)
        .map((entry) => ({ id: entry.id, answer: entry.answerType }));
    }, clickedAt);
    expect(engineRuns).toEqual(runs.map((run) => ({ id: run.id, answer: 'ran' })));

    const markers = [...workbook.markers, `${workbook.marker}_NoSheet`, `${workbook.marker}_X1`, `${workbook.marker}_Y1`];
    for (const marker of markers) {
      expect(recorder.withText(marker), `a request carries the marker ${marker}`).toEqual([]);
      expect(recorder.withText(encodeURIComponent(marker)), `a request carries the encoded marker ${marker}`).toEqual([]);
    }
    // The plain rule parameters (A1, A3, -1000, 1000) are not searched for separately: the check above
    // already allows no request but the two worker loads once opening begins, so a request carrying
    // one fails there (PR #68 review round 2, nit 1).

    // Control: a marker that travels only in a header name is found by the same search.
    const nameText = `${workbook.marker}_H`;
    await page.setExtraHTTPHeaders({ [`x-${nameText}`]: '1' });
    await page.evaluate((target) => (window.coldspotHarness as ColdspotHarness).pageFetch(target), `${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`);
    await recorder.settle();
    expect(recorder.withText(nameText).map((entry) => entry.url)).toEqual([`${APP_ORIGIN}${HARNESS_PAGE_PATH}?h=1`]);
  });
});
