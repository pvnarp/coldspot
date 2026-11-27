import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatColumn, parseCellAddress } from '../model/address';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbValidRequest } from '../testing/arbRequest';
import type { RequestWorld } from '../testing/arbRequest';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { analyze } from './analyze';
import { markKey } from './analyze/marks';
import type { MarkTable } from './analyze/marks';
import type { EngineContent, EngineNode, EngineValue } from './hyperformulaAdapter';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';
import { planLoad } from './planLoad';
import { runScenario } from './scenario';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. It reads the engine directly through the adapter (serialized content and value of
// every address in a fixed grid), so it sees the whole workbook and not only the cells a request
// names. The grid covers columns A to AD and rows 1 to 70, which holds every generated cell and
// array range (cells use rows 1 to 30, ranges end by row 31) and the seeded cells below. The
// generated formulas are the simple ones of `arbWorkbookModel` plus the seeds, which add lookups,
// volatile formulas and their dependents (owner decision 2026-11-25, "Property 10 compares content
// and stable values"). It does not show the restore of dynamic-array formulas. A cell with volatile
// reach is exempt from the value check whatever its own `upstream` reason names (owner decision
// 2026-11-25, "Property 10 exempts any volatile reach"), and the seeds build a cell that reads both
// a volatile cell and another cannot-test cell (E62). The reach is found through the engine's own
// dependents, the graph the production code walks too, so a fault in that graph would not show.

const GRID_ROWS = 70;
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
const SEED_FORMULAS: readonly string[] = [
  'A1+1',
  'SUM(A1:A3)',
  '"text"&A1',
  'B2*C3',
  'IF(A1>0,1,2)',
  'A1&B2',
  'VLOOKUP(2,A1:B3,2,TRUE)',
  'MATCH(A2,A1:A3,1)',
  // Volatile cells and their dependents (F58 to F61), reading G50 only.
  'G50+RAND()',
  'F58*2',
  'IF(NOW()>0,G50,0)',
  'F59+F60',
];
// A constant that only the volatile seeds read, so a run can write it.
const VOLATILE_INPUT = 'G50';
// A cell that reads a volatile cell (F58) and a cannot-test cell (E49, LOOKUP is unsupported).
// E49 comes first in row order, so E62's one `upstream` reason names E49, not the volatile cell
// (owner decision 2026-11-25, "Property 10 exempts any volatile reach"; task 17.8).
const TWO_ROOT_SEEDS: readonly { address: string; formula: string }[] = [
  { address: 'E49', formula: 'LOOKUP(1,A1:A3)' },
  // IFERROR keeps E62 a number, so the RAND in F58 moves its value.
  { address: 'E62', formula: 'IFERROR(E49,0)+F58' },
];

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

// A workbook name that points at the first sheet's volatile seed F58, and a seed that reads it, so
// a cell reaches a volatile cell through a name (PR #30 review round 3, should fix 1).
const NAME_SEED = { address: 'E63', formula: 'SeedDraw+1' };

function withSeeds(model: WorkbookModel): WorkbookModel {
  const first = model.sheets[0]?.name ?? '';
  return {
    ...model,
    names: [
      ...model.names.filter((n) => n.name.toLowerCase() !== 'seeddraw'),
      { name: 'SeedDraw', scope: null, reference: `'${first.replace(/'/g, "''")}'!$F$58` },
    ],
    sheets: model.sheets.map((sheet) => {
      const taken = new Set(sheet.cells.flatMap((cell) => [cell.address, ...covered(cell)]));
      const cells: CellModel[] = [...sheet.cells];
      SEED_ADDRESSES.forEach((address, index) => {
        if (!taken.has(address)) cells.push({ address, kind: 'constant', value: { type: 'number', value: index + 1 } });
      });
      SEED_FORMULAS.forEach((formula, index) => cells.push({ address: `F${50 + index}`, kind: 'formula', formula }));
      cells.push({ address: VOLATILE_INPUT, kind: 'constant', value: { type: 'number', value: 7 } });
      for (const seed of [...TWO_ROOT_SEEDS, NAME_SEED]) {
        cells.push({ address: seed.address, kind: 'formula', formula: seed.formula });
      }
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

// The cells with volatile reach (design, Components, "Volatile reach"; owner decision 2026-11-25,
// "Property 10 exempts any volatile reach"): every cell with a `volatile` or `volatileViaName`
// reason, and every cell that reads one through any chain, found through the engine's dependents
// with ranges and names followed (PR #30 review round 3, should fix 1). Keys as in `snapshot`.
function volatileReach(loaded: LoadedWorkbook, marks: MarkTable): Set<string> {
  const names = new Map<number, string>();
  for (const name of loaded.sheetKeys.values()) {
    const id = loaded.engine.sheetId(name);
    if (id !== undefined) names.set(id, name);
  }
  const reach = new Set<string>();
  const pending: EngineNode[] = [];
  const seen = new Set<string>();
  const visit = (node: EngineNode): void => {
    const id = JSON.stringify(node);
    if (seen.has(id)) return;
    seen.add(id);
    // A cell on a negative sheet is a defined name: it is followed but is not a workbook cell.
    if (node.kind === 'cell') {
      const sheet = names.get(node.sheet);
      if (sheet !== undefined) reach.add(JSON.stringify([sheet, node.row, node.col]));
      else if (node.sheet >= 0) return;
    }
    pending.push(node);
  };
  for (const key of marks.keys()) {
    if (!(marks.get(key) ?? []).some((r) => r.type === 'volatile' || r.type === 'volatileViaName')) continue;
    const bang = key.lastIndexOf('!');
    const sheet = loaded.engine.sheetId(key.slice(0, bang));
    const at = parseCellAddress(key.slice(bang + 1));
    if (sheet === undefined || !at.ok) continue;
    visit({ kind: 'cell', sheet, row: at.row - 1, col: at.column - 1 });
  }
  while (pending.length > 0) for (const next of loaded.engine.dependents(pending.pop() as EngineNode)) visit(next);
  return reach;
}

const arbCase: fc.Arbitrary<{ model: WorkbookModel; request: ScenarioRequest }> = arbWorkbookModel
  .map(withSeeds)
  .chain((model) => arbValidRequest(worldOf(model)).map((request) => ({ model, request })));

describe('scenario restore', () => {
  // leaves the content of every cell, and the value of every cell without volatile reach, as they were before the run
  it('Feature: workbook-import-formula-runner, Property 10: A run leaves the workbook as it was', () => {
    let compared = 0;
    let withInputs = 0;
    let inputsChangingAValue = 0;
    let formulaCellsRead = 0;
    let emptiedConstants = 0;
    let multiSheet = 0;
    let volatileCellsExempt = 0;
    let volatileValuesMoved = 0;
    let exemptBesideOtherRoot = 0;

    fc.assert(
      fc.property(arbCase, ({ model, request }) => {
        if (planLoad(model).failed.length > 0) return;
        const loaded = loadWorkbook(model);
        try {
          const marks = analyze(loaded, model).marks;
          const reach = volatileReach(loaded, marks);
          const control = snapshot(loaded);

          // The grid holds every cell of the model (PR #30 review round 2, should fix 2).
          for (const sheet of model.sheets) {
            for (const cell of sheet.cells) {
              const at = parseCellAddress(cell.address);
              expect(at.ok && at.row <= GRID_ROWS && at.column <= GRID_COLUMNS, `${sheet.name}!${cell.address}`).toBe(true);
            }
          }

          // A control that the snapshot can fail: writing a cell changes it, so an unrestored
          // write would be seen. The write is undone before the run.
          const firstSheetModel = model.sheets[0];
          if (firstSheetModel === undefined) return;
          const firstSheet = loaded.engine.sheetId(firstSheetModel.name);
          if (firstSheet === undefined) throw new Error('the first sheet has no id');
          const probe = { sheet: firstSheet, row: GRID_ROWS - 1, col: GRID_COLUMNS - 1 };
          const probeBefore = loaded.engine.cellSerialized(probe);
          // Content only: the write recalculates the volatile cells, whose values may move.
          const contents = (s: Map<string, CellSnapshot>): EngineContent[] => [...s.values()].map((c) => c.content);
          loaded.engine.setCells([{ address: probe, content: 'probe' }]);
          expect(contents(snapshot(loaded))).not.toEqual(contents(control));
          loaded.engine.setCells([{ address: probe, content: probeBefore }]);
          expect(contents(snapshot(loaded))).toEqual(contents(control));

          // The baseline is taken after the control, whose writes recalculate the volatile cells,
          // so a value that moves below moved in the run (PR #30 review round 2, should fix 2).
          const before = snapshot(loaded);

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

          // Exact shape: the same set of addresses, each with equal content. The value is equal too,
          // except on a formula cell with volatile reach, whose scenario result stays cannotTest.
          expect([...after.keys()]).toEqual([...before.keys()]);
          const exempt: { sheet: string; address: string }[] = [];
          for (const [key, was] of before) {
            const now = after.get(key);
            expect(now?.content, key).toEqual(was.content);
            const [sheet, row, col] = JSON.parse(key) as [string, number, number];
            const address = `${formatColumn(col + 1)}${row + 1}`;
            if (typeof was.content === 'string' && was.content.startsWith('=') && reach.has(key)) {
              exempt.push({ sheet, address });
              // The two-root shape: the cell's one upstream reason names a cell outside the reach.
              const upstream = (marks.get(markKey(sheet, address)) ?? []).find((r) => r.type === 'upstream');
              if (upstream?.type === 'upstream') {
                const at = parseCellAddress(upstream.upstream.address);
                const named = JSON.stringify([upstream.upstream.sheet, at.ok ? at.row - 1 : -1, at.ok ? at.column - 1 : -1]);
                if (!reach.has(named)) exemptBesideOtherRoot += 1;
              }
              if (!Object.is(now?.value, was.value) && JSON.stringify(now?.value) !== JSON.stringify(was.value)) {
                volatileValuesMoved += 1;
              }
              continue;
            }
            expect(now?.value, key).toEqual(was.value);
          }
          volatileCellsExempt += exempt.length;
          if (exempt.length > 0) {
            const reread = runScenario(loaded, marks, { inputs: [], outputs: exempt });
            expect(reread.results).toHaveLength(exempt.length);
            for (const result of reread.results) expect(result.kind).toBe('cannotTest');
          }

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
    expect(volatileCellsExempt).toBeGreaterThan(0);
    expect(volatileValuesMoved).toBeGreaterThan(0);
    expect(exemptBesideOtherRoot).toBeGreaterThan(0);
  }, 300_000);
});
