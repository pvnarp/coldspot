import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatColumn, parseCellAddress } from '../model/address';
import type { CellResult, ScalarValue, ScenarioRequest } from '../model/results';
import type { CellModel, ConstantValue, WorkbookModel } from '../model/workbook';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { FormulaEngine } from './FormulaEngine';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. It compares the engine with itself (a run against a fresh load of the same model with
// the inputs written into the constants), as the design's "Limits of the tests" says. It does not
// compare HyperFormula with any other implementation. The generated formulas are the simple ones
// of `arbWorkbookModel`, which hold no lookup function, so load-time lookup warnings (which read
// the constants at load time) are not part of what this test compares.

interface Target {
  sheet: string; // as spelled in the request
  sheetKey: string; // lower-cased sheet name
  address: string; // as spelled in the request
  canonical: string;
  kind: 'constant' | 'formula' | 'empty';
}

// An address no generated cell or array range reaches (cells use rows 1 to 30, ranges end by 31).
const EMPTY_ADDRESSES: readonly string[] = ['A40', 'B41', 'C42', 'AA45'];

function canonicalOf(address: string): string {
  const parsed = parseCellAddress(address);
  if (!parsed.ok) throw new Error('generated address is invalid');
  return parsed.canonical;
}

// The same cell, spelled with lower-case letters and dollar signs.
function respell(address: string, lower: boolean, dollars: boolean): string {
  const parsed = parseCellAddress(address);
  if (!parsed.ok) throw new Error('generated address is invalid');
  const letters = formatColumn(parsed.column);
  return `${dollars ? '$' : ''}${lower ? letters.toLowerCase() : letters}${dollars ? '$' : ''}${parsed.row}`;
}

function targetsOf(model: WorkbookModel): Target[] {
  const targets: Target[] = [];
  for (const sheet of model.sheets) {
    for (const cell of sheet.cells) {
      targets.push({
        sheet: sheet.name,
        sheetKey: sheet.name.toLowerCase(),
        address: cell.address,
        canonical: cell.address,
        kind: cell.kind,
      });
    }
    for (const address of EMPTY_ADDRESSES) {
      targets.push({ sheet: sheet.name, sheetKey: sheet.name.toLowerCase(), address, canonical: address, kind: 'empty' });
    }
  }
  return targets;
}

const arbValue: fc.Arbitrary<ScalarValue> = fc.oneof(
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.constantFrom('', 'TRUE', '=1+1', '#N/A', "'q", 'text'),
  fc.string({ maxLength: 12 }),
  fc.boolean(),
  fc.constant(null),
);

interface Scenario {
  model: WorkbookModel;
  request: ScenarioRequest;
}

// Cells that formulas of the sheet read, and formulas that read them, so that inputs reach formula
// results often. A seed constant is added only where the sheet holds no cell and no array range
// covers the address.
const SEED_ADDRESSES: readonly string[] = ['A1', 'A2', 'A3', 'B2', 'C3'];
const SEED_FORMULAS: readonly string[] = ['A1+1', 'SUM(A1:A3)', '"text"&A1', 'B2*C3', 'IF(A1>0,1,2)', 'A1&B2'];

function coveredBy(cell: CellModel): string[] {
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
      const taken = new Set(sheet.cells.flatMap((cell) => [cell.address, ...coveredBy(cell)]));
      const cells: CellModel[] = [...sheet.cells];
      SEED_ADDRESSES.forEach((address, index) => {
        if (!taken.has(address)) cells.push({ address, kind: 'constant', value: { type: 'number', value: index + 1 } });
      });
      SEED_FORMULAS.forEach((formula, index) => {
        cells.push({ address: `F${50 + index}`, kind: 'formula', formula });
      });
      return { ...sheet, cells: cells.sort(rowMajor) };
    }),
  };
}

// A valid request for the model: inputs on constant cells only, each cell once (by sheet
// in lower case and canonical address), any spelling of the sheet and address; outputs on any cell,
// repeats allowed.
const arbScenario: fc.Arbitrary<Scenario> = arbWorkbookModel.map(withSeeds).chain((model) => {
  const targets = targetsOf(model);
  // 8.x: an input on a formula cell or on an empty cell is rejected, so inputs go to constants only.
  const assignable = targets.filter((target) => target.kind === 'constant');
  const spelled = (target: Target): fc.Arbitrary<{ sheet: string; address: string }> =>
    fc.tuple(fc.constantFrom('same', 'lower', 'upper'), fc.boolean(), fc.boolean()).map(([how, lower, dollars]) => ({
      sheet: how === 'lower' ? target.sheet.toLowerCase() : how === 'upper' ? target.sheet.toUpperCase() : target.sheet,
      address: respell(target.address, lower, dollars),
    }));
  const seeded = assignable.filter((target) => SEED_ADDRESSES.includes(target.canonical));
  const arbTarget: fc.Arbitrary<Target> =
    seeded.length === 0
      ? fc.constantFrom(...assignable)
      : fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...seeded) }, { weight: 1, arbitrary: fc.constantFrom(...assignable) });
  const arbInputs = fc.array(
    assignable.length === 0
      ? fc.constant(null)
      : arbTarget.chain((target) => fc.tuple(spelled(target), arbValue).map(([where, value]) => ({ target, where, value }))),
    { maxLength: 6 },
  );
  const seededFormulas = targets.filter((target) => /^F5\d$/.test(target.canonical));
  const arbOutputTarget: fc.Arbitrary<Target> =
    seededFormulas.length === 0
      ? fc.constantFrom(...targets)
      : fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...seededFormulas) }, { weight: 1, arbitrary: fc.constantFrom(...targets) });
  const arbOutputs = fc.array(
    arbOutputTarget.chain((target) => spelled(target).map((where) => ({ target, where }))),
    { maxLength: 8 },
  );
  return fc.tuple(arbInputs, arbOutputs).map(([inputs, outputs]): Scenario => {
    const seen = new Set<string>();
    const request: ScenarioRequest = { inputs: [], outputs: [] };
    for (const input of inputs) {
      if (input === null) continue;
      const key = JSON.stringify([input.target.sheetKey, input.target.canonical]);
      if (seen.has(key)) continue;
      seen.add(key);
      request.inputs.push({ sheet: input.where.sheet, address: input.where.address, value: input.value });
    }
    for (const output of outputs) request.outputs.push({ sheet: output.where.sheet, address: output.where.address });
    return { model, request };
  });
});

function constantOf(value: ScalarValue): ConstantValue | null {
  if (value === null) return null;
  if (typeof value === 'number') return { type: 'number', value };
  if (typeof value === 'boolean') return { type: 'boolean', value };
  return { type: 'text', value };
}

function rowMajor(a: CellModel, b: CellModel): number {
  const left = parseCellAddress(a.address);
  const right = parseCellAddress(b.address);
  if (!left.ok || !right.ok) return 0;
  return left.row - right.row || left.column - right.column;
}

// The model with every input written into its constant cell: null empties the cell, any other value
// becomes a constant of its own type.
function withInputsWritten(model: WorkbookModel, request: ScenarioRequest): WorkbookModel {
  return {
    ...model,
    sheets: model.sheets.map((sheet) => {
      const written = new Map<string, ScalarValue>();
      for (const input of request.inputs) {
        if (input.sheet.toLowerCase() === sheet.name.toLowerCase()) written.set(canonicalOf(input.address), input.value);
      }
      const cells: CellModel[] = sheet.cells.filter((cell) => !written.has(cell.address));
      for (const [address, value] of written) {
        const constant = constantOf(value);
        if (constant !== null) cells.push({ address, kind: 'constant', value: constant });
      }
      return { ...sheet, cells: cells.sort(rowMajor) };
    }),
  };
}

describe('scenario run against a fresh load', () => {
  // Feature: workbook-import-formula-runner, Property 9: A scenario run equals a fresh load with the inputs written in
  it('returns the results of a fresh engine with the inputs written into the constants, in a finite non-negative duration', () => {
    let compared = 0;
    let skippedPartial = 0;
    let withInputs = 0;
    let withoutInputs = 0;
    let echoedOutputs = 0;
    let readOutputs = 0;
    let cannotTestOutputs = 0;
    let errorOutputs = 0;
    let valueOutputs = 0;
    let outputsOnInputCells = 0;

    fc.assert(
      fc.property(arbScenario, ({ model, request }) => {
        const active = new FormulaEngine();
        if (active.load(model).status !== 'loaded') {
          skippedPartial += 1;
          return;
        }
        const outcome = active.run(request);

        // The fresh engine: a new facade, a new load, nothing run on it before.
        const fresh = new FormulaEngine();
        const freshModel = withInputsWritten(model, request);
        expect(fresh.load(freshModel).status).toBe('loaded');
        const reference = fresh.run({ inputs: [], outputs: request.outputs });

        compared += 1;
        if (request.inputs.length > 0) withInputs += 1;
        else withoutInputs += 1;

        // 7.8: a finite duration of at least 0.
        expect(Number.isFinite(outcome.runDurationMs)).toBe(true);
        expect(outcome.runDurationMs).toBeGreaterThanOrEqual(0);
        expect(outcome.results).toHaveLength(request.outputs.length);
        expect(reference.results).toHaveLength(request.outputs.length);

        // An Output_Cell that is also an Input_Assignment returns the request's value (7.7), not a
        // read from the engine, so it is compared with the request. Every other result is compared
        // with the fresh engine.
        const lastInput = new Map<string, ScalarValue>();
        for (const input of request.inputs) {
          lastInput.set(JSON.stringify([input.sheet.toLowerCase(), canonicalOf(input.address)]), input.value);
        }
        request.outputs.forEach((output, index) => {
          const key = JSON.stringify([output.sheet.toLowerCase(), canonicalOf(output.address)]);
          const actual: CellResult | undefined = outcome.results[index];
          if (lastInput.has(key)) {
            echoedOutputs += 1;
            outputsOnInputCells += 1;
            expect(actual).toEqual({ kind: 'value', value: lastInput.get(key) });
            return;
          }
          readOutputs += 1;
          expect(actual).toEqual(reference.results[index]);
          if (actual?.kind === 'cannotTest') cannotTestOutputs += 1;
          else if (actual?.kind === 'error') errorOutputs += 1;
          else if (actual?.kind === 'value') valueOutputs += 1;
        });
      }),
      { numRuns: 300 },
    );

    // The generator reaches every case the property claims.
    expect(compared).toBeGreaterThanOrEqual(100);
    expect(withInputs).toBeGreaterThan(0);
    expect(withoutInputs).toBeGreaterThan(0);
    expect(echoedOutputs).toBeGreaterThan(0);
    expect(outputsOnInputCells).toBe(echoedOutputs);
    expect(readOutputs).toBeGreaterThan(0);
    expect(cannotTestOutputs).toBeGreaterThan(0);
    expect(errorOutputs).toBeGreaterThan(0);
    expect(valueOutputs).toBeGreaterThan(0);
    expect(skippedPartial).toBeLessThan(compared);
  }, 120_000);
});
