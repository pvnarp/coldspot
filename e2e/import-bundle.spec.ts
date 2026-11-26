import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { importWorkbook } from '../src/import/importWorkbook';
import { buildZip } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';
import type { ColdspotHarness } from './harness';
import { recordRequests } from './fixtures';
import { HARNESS_PAGE_PATH } from './server';
import { expectNoHarnessWorkerCopy, expectShipped, harnessWorkers } from './shipped';

// SheetJS inside the built Vite worker bundle, and cost on large inputs (task 25.6, requirements
// 3.3, 3.5, 3.10 and 5.2).
//
// Part 1 opens findings-tour.xlsx through the real service (the built Import_Worker, then the
// Engine_Worker) and compares the model with the one the Node importer makes from the same bytes
// (the Node result of task 13.10, src/import/sheetjsBuild.test.ts).
//
// Part 2 builds a workbook near 10 MiB at test time (never stored in the repo) and opens it. The
// open must end ready, with no import_timeout rejection, so the import ended inside the 30 second
// limit of the ImportClient. The elapsed time is the whole open (import and engine load) and is
// printed, with the page's JS heap before and after. No threshold is asserted beyond that limit.
//
// Part 3 times the engine build of one dense sheet of 1 991 000 array slots (1000 rows, each
// reaching column 1990, so 1000 + 1000 * 1990 slots, under MAX_ALLOCATION of 2 000 000) in a fresh
// EngineClient, through the threshold address mapping policy, and runs one scenario on it.
//
// Limits: Chromium only, one run each, so the times are single samples on this machine. The
// generated package is a zip written by SheetJS CFB.write, whose entries are stored and not
// deflated, so the inflate passes read stored data and do not measure the cost of deflated data.
// The heap figure is the page's, from the non-standard performance.memory, and leaves out both
// workers. The dense sheet holds numbers and one formula per row.

const MIB = 1048576;
const TARGET_BYTES = Math.floor(9.8 * MIB);
const MAX_FILE_BYTES = 10 * MIB;
const BIG_PATH = '/__e2e/generated-big.xlsx';
const DENSE_ROWS = 1000;
const DENSE_COLUMNS = 1990;

interface HeapReader {
  memory?: { usedJSHeapSize: number };
}

function report(label: string, text: string): void {
  test.info().annotations.push({ type: label, description: text });
  process.stdout.write(`[import-bundle] ${label}: ${text}\n`);
}

// A package of about `target` bytes: a modest block of numeric cells, then rows of one long text
// cell each (text is capped at 32 767 characters per cell), which fill the rest of the budget.
function largeWorkbookBytes(target: number): Uint8Array {
  let rows = '';
  let used = 0;
  for (let row = 1; row <= 3000; row += 1) {
    let cells = '';
    for (let column = 0; column < 10; column += 1) {
      cells += `<c r="${String.fromCharCode(65 + column)}${row}"><v>${row * 7 + column}</v></c>`;
    }
    const text = `<row r="${row}">${cells}</row>`;
    rows += text;
    used += text.length;
  }
  const filler = 'abcdefghijklmnopqrstuvwxyz0123456789 '.repeat(886).slice(0, 32000);
  let row = 3001;
  while (used < target - 20000) {
    const text = `<row r="${row}"><c r="A${row}" t="inlineStr"><is><t>${filler}</t></is></c></row>`;
    rows += text;
    used += text.length;
    row += 1;
  }
  return buildZip(xlsxParts([{ name: 'Big', xml: worksheetXml(rows) }]));
}

test.describe('SheetJS in the built worker bundle', () => {
  test('findings-tour.xlsx imports through the built Import_Worker to the Node model', async ({ page }) => {
    const bytes = Uint8Array.from(readFileSync(resolve(process.cwd(), 'public', 'samples', 'findings-tour.xlsx')));
    const expected = importWorkbook(bytes, 'findings-tour.xlsx');
    if (!expected.ok) throw new Error(`the Node importer rejected the sample with ${expected.rejection.code}`);

    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    // SheetJS runs in the Import_Worker shipped in dist/, and the model crosses the shipped
    // Engine_Worker: each is picked by its creation event (PR #61 review round 1, blocking 1).
    const urls = await harnessWorkers(page);
    expectShipped(urls);
    const importCreated = page.waitForEvent('worker', { predicate: (worker) => worker.url() === urls.import });
    const engineCreated = page.waitForEvent('worker', { predicate: (worker) => worker.url() === urls.engine });
    const state = await page.evaluate(
      ({ name, data }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, data),
      { name: 'findings-tour.xlsx', data: [...bytes] },
    );
    await Promise.all([importCreated, engineCreated]);
    await recorder.settle();
    expectNoHarnessWorkerCopy(recorder);
    expect(state.rejection).toBeNull();
    expect(state.engineFailure).toBeNull();
    expect(state.phase).toBe('ready');
    expect(state.current?.model).toEqual(expected.model);
    // The model that crossed two workers is the plain data the Node importer made, key for key.
    expect(JSON.parse(JSON.stringify(state.current?.model))).toEqual(JSON.parse(JSON.stringify(expected.model)));
  });

  test('a workbook near 10 MiB imports within the 30 second limit', async ({ page }) => {
    test.setTimeout(300_000);
    const bytes = largeWorkbookBytes(TARGET_BYTES);
    report('generated size', `${String(bytes.length)} bytes (${(bytes.length / MIB).toFixed(2)} MiB)`);
    expect(bytes.length).toBeGreaterThan(9 * MIB);
    expect(bytes.length).toBeLessThanOrEqual(MAX_FILE_BYTES);

    await page.route(`**${BIG_PATH}`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(bytes) }),
    );
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');

    const run = await page.evaluate(async (path) => {
      const heap = (): number | null => (performance as unknown as HeapReader).memory?.usedJSHeapSize ?? null;
      // eslint-disable-next-line no-restricted-globals -- test-only page code reads the generated file from a routed same-origin path.
      const response = await fetch(path);
      const data = Array.from(new Uint8Array(await response.arrayBuffer()));
      const before = heap();
      const started = performance.now();
      const state = await (window.coldspotHarness as ColdspotHarness).openBytes('generated-big.xlsx', data);
      const elapsedMs = performance.now() - started;
      return {
        phase: state.phase,
        rejection: state.rejection?.code ?? null,
        failure: state.engineFailure === null ? null : 'engine failure',
        sheets: state.current?.summary.sheets.map((sheet) => sheet.name) ?? [],
        elapsedMs,
        before,
        after: heap(),
      };
    }, BIG_PATH);

    report('open time', `${(run.elapsedMs / 1000).toFixed(2)} s for import and engine load together`);
    report(
      'page heap',
      run.before === null || run.after === null
        ? 'performance.memory not available'
        : `${(run.before / MIB).toFixed(1)} MiB before, ${(run.after / MIB).toFixed(1)} MiB after (page only, workers excluded)`,
    );
    expect(run.rejection).toBeNull();
    expect(run.failure).toBeNull();
    expect(run.phase).toBe('ready');
    expect(run.sheets).toEqual(['Big']);
  });

  test('a dense sheet near the 2 000 000 slot limit builds in the engine', async ({ page }) => {
    test.setTimeout(600_000);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');

    const run = await page.evaluate(
      async ({ rows, columns }) => {
        const heap = (): number | null => (performance as unknown as HeapReader).memory?.usedJSHeapSize ?? null;
        const letters = (column: number): string => {
          let rest = column;
          let text = '';
          while (rest > 0) {
            text = String.fromCharCode(65 + ((rest - 1) % 26)) + text;
            rest = Math.floor((rest - 1) / 26);
          }
          return text;
        };
        const cells: Array<
          | { address: string; kind: 'constant'; value: { type: 'number'; value: number } }
          | { address: string; kind: 'formula'; formula: string }
        > = [];
        for (let row = 1; row <= rows; row += 1) {
          cells.push({ address: `A${String(row)}`, kind: 'formula', formula: `SUM(B${String(row)}:D${String(row)})` });
          for (let column = 2; column <= columns; column += 1) {
            cells.push({
              address: `${letters(column)}${String(row)}`,
              kind: 'constant',
              value: { type: 'number', value: (row * column) % 97 },
            });
          }
        }
        const model = {
          fileName: 'dense.xlsx',
          date1904: false,
          sheets: [{ name: 'Dense', visibility: 'visible' as const, cells }],
          names: [],
          externalLinks: [],
        };
        const request = {
          inputs: [{ sheet: 'Dense', address: 'B1', value: 7 }],
          outputs: [{ sheet: 'Dense', address: 'A1' }],
        };
        const before = heap();
        const started = performance.now();
        const outcome = await (window.coldspotHarness as ColdspotHarness).loadModelAndRun(model, request);
        const elapsedMs = performance.now() - started;
        return { cellCount: cells.length, outcome, elapsedMs, before, after: heap() };
      },
      { rows: DENSE_ROWS, columns: DENSE_COLUMNS },
    );

    report('dense cells', `${String(run.cellCount)} cells, ${String(DENSE_ROWS + DENSE_ROWS * DENSE_COLUMNS)} array slots`);
    report('dense load and one scenario', `${(run.elapsedMs / 1000).toFixed(2)} s (includes sending the model to the worker)`);
    report(
      'page heap',
      run.before === null || run.after === null
        ? 'performance.memory not available'
        : `${(run.before / MIB).toFixed(1)} MiB before, ${(run.after / MIB).toFixed(1)} MiB after (page only, workers excluded)`,
    );
    // B1 is 7, C1 is (1 * 3) % 97 = 3 and D1 is (1 * 4) % 97 = 4, so A1 is 14.
    expect(run.outcome.results).toEqual([{ kind: 'value', value: 14 }]);
  });
});
