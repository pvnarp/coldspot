import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { importWorkbook } from '../src/import/importWorkbook';
import type { CellModel } from '../src/model/workbook';
import { deflatedWorkbook } from './deflatedWorkbook';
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
// Part 2 builds a workbook near the 10 MiB on-disk limit at test time (never stored in the repo),
// with every entry deflated, so the two inflate passes (CFB.read of the entries, then the SheetJS
// parse) and the restore passes that read the worksheet entries do real work (PR #61 review round
// 1, blocking 5). It opens the file through the shipped workers and asserts, on its own, that the
// time from the post of the bytes to the Import_Worker's `imported` answer with the same request id
// is at most the 30 second limit of requirement 3.10. That span is the one the ImportClient's limit covers: it leaves out preparing
// the file on the page and the engine load, and it includes passing the bytes to the worker and
// the model back. The model must hold every cell, checked by count and by the last cell of `Big`
// and the last numeric cell. The bytes-to-model time, the whole open and the page's heap are printed.
//
// Part 3 times the engine build of one dense sheet of 1 991 000 array slots (1000 rows, each
// reaching column 1990, so 1000 + 1000 * 1990 slots, under MAX_ALLOCATION of 2 000 000) in a fresh
// EngineClient on the shipped Engine_Worker, through the threshold address mapping policy, and runs
// one scenario on it. The engine keeps its 10 second deadline per request (a product requirement),
// so on a busy machine a correct engine can fail this test by answering late. The test prints the
// page's post of the model, the load and the scenario times before it asserts, so such a failure
// shows which step took the time.
//
// Limits: Chromium only, one run each, so the times are single samples on this machine. The text of
// the large workbook is pseudo-random letters and digits, which deflate shrinks to about three
// quarters; a real workbook compresses further, so it holds more uncompressed data for the same
// file size. The heap figure is the page's, from the non-standard performance.memory, and leaves
// out both workers. The dense sheet holds numbers and one formula per row. One run within the limit
// does not show the app's watchdog is 30 seconds (that is the ImportClient tests' job), and the model
// check reads the count and two cells, so a wrong cell in the middle would not be seen.

const MIB = 1048576;
const MAX_FILE_BYTES = 10 * MIB;
// Requirement 3.10: an import that takes longer than 30 seconds is cancelled. Written here as the
// number, not read from the app's constant, so a raised limit in the app fails this test.
const IMPORT_LIMIT_MS = 30_000;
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

// The compression method of each local header, in file order.
function entryMethods(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const methods: number[] = [];
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    methods.push(view.getUint16(offset + 8, true));
    offset += 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true) + view.getUint32(offset + 18, true);
  }
  return methods;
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
    // A failed assertion before these are awaited leaves them to reject when the page closes.
    for (const waiting of [importCreated, engineCreated]) void waiting.catch(() => undefined);
    const state = await page.evaluate(
      ({ name, data }) => (window.coldspotHarness as ColdspotHarness).openBytes(name, data),
      { name: 'findings-tour.xlsx', data: [...bytes] },
    );
    // The outcome first: a rejected import makes no Engine_Worker, so its creation event would never come.
    expect(state.rejection).toBeNull();
    expect(state.engineFailure).toBeNull();
    expect(state.phase).toBe('ready');
    await Promise.all([importCreated, engineCreated]);
    await recorder.settle();
    expectNoHarnessWorkerCopy(recorder);
    expect(state.current?.model).toEqual(expected.model);
    // The model that crossed two workers is the plain data the Node importer made, key for key.
    expect(JSON.parse(JSON.stringify(state.current?.model))).toEqual(JSON.parse(JSON.stringify(expected.model)));
  });

  test('a deflated workbook near 10 MiB goes from bytes to model within the 30 second limit, with every cell', async ({ page }) => {
    test.setTimeout(300_000);
    const book = deflatedWorkbook(MAX_FILE_BYTES);
    report(
      'generated size',
      `${String(book.bytes.length)} bytes on disk (${(book.bytes.length / MIB).toFixed(2)} MiB), ${(book.uncompressedBytes / MIB).toFixed(2)} MiB inflated, ${String(book.cellCount)} cells`,
    );
    expect(book.bytes.length).toBeGreaterThan(9.5 * MIB);
    expect(book.bytes.length).toBeLessThanOrEqual(MAX_FILE_BYTES);
    // Every entry is deflated (method 8), and the inflated data is larger than the file.
    const methods = entryMethods(book.bytes);
    expect(methods.length).toBeGreaterThanOrEqual(4);
    expect(methods.every((method) => method === 8)).toBe(true);
    expect(book.uncompressedBytes).toBeGreaterThan(book.bytes.length);

    await page.route(`**${BIG_PATH}`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(book.bytes) }),
    );
    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    const urls = await harnessWorkers(page);
    expectShipped(urls);
    const importCreated = page.waitForEvent('worker', { predicate: (worker) => worker.url() === urls.import });
    const engineCreated = page.waitForEvent('worker', { predicate: (worker) => worker.url() === urls.engine });
    // A failed assertion before these are awaited leaves them to reject when the page closes.
    for (const waiting of [importCreated, engineCreated]) void waiting.catch(() => undefined);

    const run = await page.evaluate(
      async ({ path, lastAddress, numberAddress }) => {
        const harness = window.coldspotHarness as ColdspotHarness;
        const heap = (): number | null => (performance as unknown as HeapReader).memory?.usedJSHeapSize ?? null;
        // eslint-disable-next-line no-restricted-globals -- test-only page code reads the generated file from a routed same-origin path.
        const response = await fetch(path);
        const data = Array.from(new Uint8Array(await response.arrayBuffer()));
        const firstRequest = harness.workerRequests.length;
        const before = heap();
        const started = performance.now();
        const state = await harness.openBytes('generated-big.xlsx', data);
        const openMs = performance.now() - started;
        const imports = harness.workerRequests.slice(firstRequest).filter((entry) => entry.worker === 'import');
        const timing = imports[0];
        const big = state.current?.model.sheets.find((sheet) => sheet.name === 'Big');
        return {
          phase: state.phase,
          rejection: state.rejection?.code ?? null,
          failure: state.engineFailure === null ? null : 'engine failure',
          sheets: state.current?.summary.sheets.map((sheet) => sheet.name) ?? [],
          imports: imports.map((entry) => ({ type: entry.type, answerType: entry.answerType })),
          bytesToModelMs: timing === undefined || timing.answeredAt === null ? null : timing.answeredAt - timing.postedAt,
          openMs,
          cellCount: big?.cells.length ?? 0,
          lastCell: big?.cells.find((cell) => cell.address === lastAddress) ?? null,
          lastNumber: big?.cells.find((cell) => cell.address === numberAddress) ?? null,
          before,
          after: heap(),
        };
      },
      { path: BIG_PATH, lastAddress: book.lastCell.address, numberAddress: book.lastNumber.address },
    );

    report('bytes to model', run.bytesToModelMs === null ? 'no answer was timed' : `${(run.bytesToModelMs / 1000).toFixed(2)} s from the post of the bytes to the Import_Worker's imported answer`);
    report('open time', `${(run.openMs / 1000).toFixed(2)} s for the whole open (reading the file, import and engine load)`);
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
    // One import request, timed on its own from its post to the `imported` answer with its id,
    // within the limit. Requirement 3.10 cancels an import that takes longer than 30 seconds, so
    // exactly 30 000 ms is still inside (PR #61 review round 2, blocking 4).
    expect(run.imports).toEqual([{ type: 'import', answerType: 'imported' }]);
    expect(run.bytesToModelMs).not.toBeNull();
    expect(run.bytesToModelMs ?? Infinity).toBeLessThanOrEqual(IMPORT_LIMIT_MS);
    // Every cell arrived, the last text cell of the sheet with all its characters.
    expect(run.cellCount).toBe(book.cellCount);
    expect(run.lastNumber as CellModel | null).toEqual(book.lastNumber);
    expect(run.lastCell as CellModel | null).toEqual(book.lastCell);
    // Both shipped workers ran it. Checked after the outcome: a rejected import makes no Engine_Worker.
    await Promise.all([importCreated, engineCreated]);
    await recorder.settle();
    expectNoHarnessWorkerCopy(recorder);
  });

  test('a dense sheet near the 2 000 000 slot limit builds in the engine', async ({ page }) => {
    test.setTimeout(600_000);
    const recorder = recordRequests(page);
    await page.goto(HARNESS_PAGE_PATH);
    await page.waitForSelector('html[data-harness="ready"]');
    const urls = await harnessWorkers(page);
    expectShipped(urls);
    const engineCreated = page.waitForEvent('worker', { predicate: (worker) => worker.url() === urls.engine });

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
        const timed = await (window.coldspotHarness as ColdspotHarness).loadModelAndRunTimed(model, request);
        const elapsedMs = performance.now() - started;
        return { cellCount: cells.length, timed, elapsedMs, before, after: heap() };
      },
      { rows: DENSE_ROWS, columns: DENSE_COLUMNS },
    );

    await engineCreated;
    await recorder.settle();
    expectNoHarnessWorkerCopy(recorder);
    report('dense cells', `${String(run.cellCount)} cells, ${String(DENSE_ROWS + DENSE_ROWS * DENSE_COLUMNS)} array slots`);
    // The times are printed before any assertion, so a run that hits the product's 10 second engine
    // deadline still shows where the time went (PR #61 review round 2, should fix 5).
    const seconds = (ms: number | null): string => (ms === null ? 'not answered' : `${(ms / 1000).toFixed(2)} s`);
    report('dense model post', `${seconds(run.timed.loadPostMs)} on the page to send the model to the worker`);
    report('dense load', `${seconds(run.timed.loadMs)} from the start of the post of the load to its answer (the post above, the worker's copy of the model and the engine build)`);
    report('dense scenario', `${seconds(run.timed.scenarioMs)} from the post of the run to its answer`);
    report('dense load and one scenario', `${(run.elapsedMs / 1000).toFixed(2)} s in all, including the new worker's start`);
    report(
      'page heap',
      run.before === null || run.after === null
        ? 'performance.memory not available'
        : `${(run.before / MIB).toFixed(1)} MiB before, ${(run.after / MIB).toFixed(1)} MiB after (page only, workers excluded)`,
    );
    expect(run.timed.failure, 'the dense load or run failed; the times above show which step was slow').toBeNull();
    // B1 is 7, C1 is (1 * 3) % 97 = 3 and D1 is (1 * 4) % 97 = 4, so A1 is 14.
    expect(run.timed.outcome?.results).toEqual([{ kind: 'value', value: 14 }]);
  });
});
