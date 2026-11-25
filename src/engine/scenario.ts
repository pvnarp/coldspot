import { parseCellAddress } from '../model/address';
import type { CellResult, ScalarValue, ScenarioOutcome, ScenarioRequest } from '../model/results';
import type { ReadonlyMarks } from './analyze/marks';
import { markKey } from './analyze/marks';
import { toCellResult } from './cellResult';
import { EngineFaultError, faultCodeOf } from './engineFault';
import type { EngineAddress, EngineContent } from './hyperformulaAdapter';
import type { LoadedWorkbook } from './loadWorkbook';
import { ScenarioRejectedError, validateRequest } from './validateRequest';

// What a run reads from a loaded workbook.
export type ScenarioTarget = Pick<LoadedWorkbook, 'engine' | 'sheetKeys' | 'loadContent' | 'cellKind'>;

interface ResolvedCell {
  sheetName: string;
  canonical: string;
  address: EngineAddress;
}

function resolve(target: ScenarioTarget, sheet: string, address: string): ResolvedCell {
  // `validateRequest` passed, so the sheet and the address are valid.
  const parsed = parseCellAddress(address);
  const sheetName = target.sheetKeys.get(sheet.toLowerCase());
  const sheetId = sheetName === undefined ? undefined : target.engine.sheetId(sheetName);
  if (!parsed.ok || sheetName === undefined || sheetId === undefined) {
    throw new EngineFaultError('run_exception');
  }
  return {
    sheetName,
    canonical: parsed.canonical,
    address: { sheet: sheetId, row: parsed.row - 1, col: parsed.column - 1 },
  };
}

function cellKey(cell: ResolvedCell): string {
  return JSON.stringify([cell.sheetName, cell.canonical]);
}

// Text is written with an apostrophe in front so the engine reads it as text (design, `run` step 3).
function inputContent(value: ScalarValue): EngineContent {
  return typeof value === 'string' ? "'" + value : value;
}

// Runs one scenario (design, "`run` steps"). The request is validated first: a rejected request
// throws `ScenarioRejectedError` and writes nothing. After that every written address is restored
// in a `finally`-style step that runs whatever happens in the write and read steps, and read back
// against `loadContent`. A failed run returns no outcome and throws an `EngineFaultError`:
// `restore_exception` when the restore or its read-back fails, otherwise the cause the throw
// carries (`license`, `network_disabled`) or `run_exception`.
export function runScenario(
  target: ScenarioTarget,
  marks: ReadonlyMarks,
  request: ScenarioRequest,
): ScenarioOutcome {
  // Validation reads the engine (the live array query), so a throw there other than the rejection
  // is a fault like any other, with no library text (PR #30 review round 2, should fix 1).
  try {
    validateRequest(request, target);
  } catch (error) {
    if (error instanceof ScenarioRejectedError) throw error;
    throw new EngineFaultError(faultCodeOf(error));
  }
  const { engine } = target;
  // Run step 2: the clock starts right after validation. Resolving the cells is part of the run,
  // so a throw there is a fault like a throw while writing or reading (PR #30 review round 1,
  // should fix 2). `written` lists the inputs from the moment their batch starts, so a batch that
  // throws part way is restored in full.
  let written: { cell: ResolvedCell; value: ScalarValue }[] = [];
  let outcome: ScenarioOutcome | undefined;
  let failure: { cause: unknown } | undefined;
  let restored = true;
  try {
    // A throw from the first clock read is a timing failure: run_exception (task 17.4).
    const start = performance.now();
    const inputs = request.inputs.map((input) => ({
      cell: resolve(target, input.sheet, input.address),
      value: input.value,
    }));
    const echoed = new Map<string, ScalarValue>();
    for (const input of inputs) echoed.set(cellKey(input.cell), input.value);
    if (inputs.length > 0) {
      written = inputs;
      engine.setCells(inputs.map((input) => ({ address: input.cell.address, content: inputContent(input.value) })));
    }
    const results: CellResult[] = request.outputs.map((output) => {
      const cell = resolve(target, output.sheet, output.address);
      // An output that is also an input echoes the request's value (7.7).
      if (echoed.has(cellKey(cell))) return { kind: 'value', value: echoed.get(cellKey(cell)) ?? null };
      const [head, ...tail] = marks.get(markKey(cell.sheetName, cell.canonical)) ?? [];
      if (head !== undefined) return { kind: 'cannotTest', reasons: [head, ...tail] };
      return toCellResult(engine.cellValue(cell.address));
    });
    outcome = { results, runDurationMs: Math.max(0, performance.now() - start) };
  } catch (error) {
    failure = { cause: error };
  } finally {
    // Run step 6: the restore runs in every case, so no exit from the block above can skip it
    // (PR #30 review round 3, nit 1). The read-back comes after the duration was computed.
    try {
      if (written.length > 0) {
        const loadTime = (cell: ResolvedCell): EngineContent =>
          target.loadContent.get(cell.sheetName)?.get(cell.canonical) ?? null;
        engine.setCells(written.map((input) => ({ address: input.cell.address, content: loadTime(input.cell) })));
        for (const input of written) {
          if (engine.cellSerialized(input.cell.address) !== loadTime(input.cell)) restored = false;
        }
      }
    } catch {
      restored = false;
    }
  }

  if (!restored) throw new EngineFaultError('restore_exception');
  if (failure !== undefined || outcome === undefined) throw new EngineFaultError(faultCodeOf(failure?.cause));
  return outcome;
}
