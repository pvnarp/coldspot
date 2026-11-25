import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatColumn, parseCellAddress } from '../model/address';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbValidRequest } from '../testing/arbRequest';
import type { RequestWorld } from '../testing/arbRequest';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { analyze } from './analyze';
import type { EngineContent, EngineValue } from './hyperformulaAdapter';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';
import { planLoad } from './planLoad';
import { runScenario } from './scenario';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. It reads the engine directly through the adapter (serialized content and value of
// every address in a fixed grid), so it sees the whole workbook and not only the cells a request
// names. The grid covers columns A to AD and rows 1 to 60, which holds every generated cell and
// array range (cells use rows 1 to 30, ranges end by row 31) and the seeded cells below. The
// generated formulas are the simple ones of `arbWorkbookModel` plus the seeds, so this does not
// show the restore of lookup, volatile or dynamic-array formulas.

const GRID_ROWS = 60;
const GRID_COLUMNS = 30;

interface CellSnapshot {
  content: EngineContent;
  value: EngineValue;
}

function rowMajor(a: CellModel, b: CellModel): number {
  const left = parseCellAddress(a.address);
  const right = parseCellAddress(b.address);
  if (!left.ok || !right.ok) return 0;
  return left.row - right.row || left.column - right.column;
}

// Constants that the seeded formulas read, and formulas that read them, so that inputs reach
// formula cells often. A seed constant is skipped where a cell or an array range already is.
const SEED_ADDRESSES: readonly string[] = ['A1', 'A2', 'A3', 'B2', 'C3'];
const SEED_FORMULAS: readonly string[] = ['A1+1', 'SUM(A1:A3)', '"text"&A1', 'B2*C3', 'IF(A1>0,1,2)', 'A1&B2'];

function covered(cell: CellModel): string[] {
  if (cell.kind !== 'formula' || cell.arrayRange === undefined) return [];
  const [from, to] = cell.arrayRange.split(':');
  const a = parseCellAddress(from);
  const b = parseCellAddress(to);
  if (!a.ok || !b.ok) return [];
  const out: string[] = [];
  for (let row = a.row; row <= b.row; row += 1) {
    for (let column = a.column; column <= b.column; column += 1) out.push(`${formatColumn(column)}${row}`);
  }
  return out;
}

function withSeeds(model: WorkbookModel): WorkbookModel {
  return {
    ...model,
    sheets: model.sheets.map((sheet) => {
      const taken = new Set(sheet.cells.flatMap((cell) => [cell.address, ...covered(cell)]));
      const cells: CellModel[] = [...sheet.cells];
      SEED_ADDRESSES.forEach((address, index) => {
        if (!taken.has(address)) cells.push({ address, kind: 'constant', value: { type: 'number', value: index + 1 } });
      });
      SEED_FORMULAS.forEach((formula, index) => cells.push({ address: `F${50 + index}`, kind: 'formula', formula }));
      return { ...sheet, cells: cells.sort(rowMajor) };
    }),
  };
}

function worldOf(model: WorkbookModel): RequestWorld {
  return {
    sheetNames: model.sheets.map((sheet) => sheet.name),
    cells: model.sheets.flatMap((sheet) =>
      sheet.cells.map((cell) => ({ sheet: sheet.name, address: cell.address, kind: cell.kind })),
    ),
  };
}

// The content and value at every address of the grid, on every sheet, keyed by sheet and address.
function snapshot(loaded: LoadedWorkbook): Map<string, CellSnapshot> {
  const out = new Map<string, CellSnapshot>();
  for (const name of loaded.sheetKeys.values()) {
    const sheet = loaded.engine.sheetId(name);
    if (sheet === undefined) throw new Error('a loaded sheet has no id');
    for (let row = 0; row < GRID_ROWS; row += 1) {
      for (let col = 0; col < GRID_COLUMNS; col += 1) {
        const address = { sheet, row, col };
        out.set(JSON.stringify([name, row, col]), {
          content: loaded.engine.cellSerialized(address),
          value: loaded.engine.cellValue(address),
        });
      }
    }
  }
  return out;
}

const arbCase: fc.Arbitrary<{ model: WorkbookModel; request: ScenarioRequest }> = arbWorkbookModel
  .map(withSeeds)
  .chain((model) => arbValidRequest(worldOf(model)).map((request) => ({ model, request })));

describe('scenario restore', () => {
  // Feature: workbook-import-formula-runner, Property 10: A run leaves the workbook as it was
  it('leaves the content and value of every cell of every sheet as they were before the run', () => {
    let compared = 0;
    let withInputs = 0;
    let inputsChangingAValue = 0;
    let formulaCellsRead = 0;
    let emptiedConstants = 0;
    let multiSheet = 0;

    fc.assert(
      fc.property(arbCase, ({ model, request }) => {
        if (planLoad(model).failed.length > 0) return;
        const loaded = loadWorkbook(model);
        try {
          const marks = analyze(loaded, model).marks;
          const before = snapshot(loaded);

          // A control that the snapshot can fail: writing a cell changes it, so an unrestored
          // write would be seen. The write is undone before the run.
          const firstSheetModel = model.sheets[0];
          if (firstSheetModel === undefined) return;
          const firstSheet = loaded.engine.sheetId(firstSheetModel.name);
          if (firstSheet === undefined) throw new Error('the first sheet has no id');
          const probe = { sheet: firstSheet, row: GRID_ROWS - 1, col: GRID_COLUMNS - 1 };
          const probeBefore = loaded.engine.cellSerialized(probe);
          loaded.engine.setCells([{ address: probe, content: 'probe' }]);
          expect(snapshot(loaded)).not.toEqual(before);
          loaded.engine.setCells([{ address: probe, content: probeBefore }]);
          expect(snapshot(loaded)).toEqual(before);

          runScenario(loaded, marks, request);
          const after = snapshot(loaded);

          compared += 1;
          if (model.sheets.length > 1) multiSheet += 1;
          if (request.inputs.length > 0) withInputs += 1;
          for (const input of request.inputs) {
            const sheet = model.sheets.find((s) => s.name.toLowerCase() === input.sheet.toLowerCase());
            const parsed = parseCellAddress(input.address);
            const cell = sheet?.cells.find((c) => parsed.ok && c.address === parsed.canonical);
            if (cell?.kind === 'constant') {
              const was = before.get(JSON.stringify([sheet?.name, parsed.ok ? parsed.row - 1 : 0, parsed.ok ? parsed.column - 1 : 0]));
              if (was !== undefined && (input.value === null || was.value !== input.value)) inputsChangingAValue += 1;
              if (input.value === null) emptiedConstants += 1;
            }
          }
          formulaCellsRead += model.sheets.reduce((n, s) => n + s.cells.filter((c) => c.kind === 'formula').length, 0);

          // Exact shape: the same set of addresses, each with equal content and equal value.
          expect([...after.keys()]).toEqual([...before.keys()]);
          for (const [key, was] of before) expect(after.get(key)).toEqual(was);
        } finally {
          loaded.engine.destroy();
        }
      }),
      { numRuns: 200 },
    );

    // The generator reaches every case the property claims.
    expect(compared).toBeGreaterThanOrEqual(100);
    expect(withInputs).toBeGreaterThan(0);
    expect(inputsChangingAValue).toBeGreaterThan(0);
    expect(emptiedConstants).toBeGreaterThan(0);
    expect(formulaCellsRead).toBeGreaterThan(0);
    expect(multiSheet).toBeGreaterThan(0);
  }, 300_000);
});
