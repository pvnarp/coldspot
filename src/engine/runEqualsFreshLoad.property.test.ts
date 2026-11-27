import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatColumn, parseCellAddress } from '../model/address';
import type { CellResult, ScalarValue, ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { FormulaEngine } from './FormulaEngine';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. It compares the engine with itself: a run on an engine that has already run up to two
// other requests against the same request on a fresh load of the original model (requirement 7.4;
// owner decision 2026-11-25, "Property 9 follows requirement 7.4"). It does not compare HyperFormula
// with any other implementation, and it does not check recalculation against a model with the
// inputs built in (the decision names that cost; Property 10 and the run unit tests cover writes).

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
  earlier: ScenarioRequest[];
  request: ScenarioRequest;
}

// Cells that formulas of the sheet read, and formulas that read them, so that inputs reach formula
// results often. A seed constant is added only where the sheet holds no cell and no array range
// covers the address.
const SEED_ADDRESSES: readonly string[] = ['A1', 'A2', 'A3', 'B2', 'C3'];
// The lookups (PR #30 review round 1, blocking 2) include a MATCH whose mode reads F56, a cell that
// holds empty text when C3 holds its seed value 5 at load (11.18), so a run that writes C3 keeps a
// mark that a model with the input built in would not carry.
const SEED_FORMULAS: readonly string[] = [
  'A1+1',
  'SUM(A1:A3)',
  '"text"&A1',
  'B2*C3',
  'IF(A1>0,1,2)',
  'A1&B2',
  'IF(C3=5,"",0)',
  'MATCH(2,A1:A3,F56)',
  'VLOOKUP(2,A1:B3,2,TRUE)',
  'MATCH(A2,A1:A3,1)',
  'HLOOKUP(2,A1:C1,1)',
  '_xlfn.XLOOKUP(A1,A1:A3,B1:B3,"nf",-1)',
];
const LOOKUP_FORMULA = /LOOKUP\(|MATCH\(/;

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
function arbRequestFor(model: WorkbookModel): fc.Arbitrary<ScenarioRequest> {
  const targets = targetsOf(model);
  // 8.x: an input on a formula cell or on an empty cell is rejected, so inputs go to constants only.
  const assignable = targets.filter((target) => target.kind === 'constant');
  const spelled = (target: Target): fc.Arbitrary<{ sheet: string; address: string }> =>
    fc.tuple(fc.constantFrom('same', 'lower', 'upper'), fc.boolean(), fc.boolean()).map(([how, lower, dollars]) => ({
      sheet: how === 'lower' ? target.sheet.toLowerCase() : how === 'upper' ? target.sheet.toUpperCase() : target.sheet,
      address: respell(target.address, lower, dollars),
    }));
  const seeded = assignable.filter((target) => SEED_ADDRESSES.includes(target.canonical));
  // With no constant cell the request has no inputs; `fc.constantFrom` needs at least one value,
  // so the target arbitrary is built only when there is one.
  const arbTarget = (): fc.Arbitrary<Target> =>
    seeded.length === 0
      ? fc.constantFrom(...assignable)
      : fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...seeded) }, { weight: 1, arbitrary: fc.constantFrom(...assignable) });
  const arbInputs = fc.array(
    assignable.length === 0
      ? fc.constant(null)
      : arbTarget().chain((target) => fc.tuple(spelled(target), arbValue).map(([where, value]) => ({ target, where, value }))),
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
  return fc.tuple(arbInputs, arbOutputs).map(([inputs, outputs]): ScenarioRequest => {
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
    return request;
  });
}

// The request under test, after up to two other requests run on the same engine.
const arbScenario: fc.Arbitrary<Scenario> = arbWorkbookModel.map(withSeeds).chain((model) =>
  fc
    .record({ earlier: fc.array(arbRequestFor(model), { maxLength: 2 }), request: arbRequestFor(model) })
    .map(({ earlier, request }): Scenario => ({ model, earlier, request })),
);

function rowMajor(a: CellModel, b: CellModel): number {
  const left = parseCellAddress(a.address);
  const right = parseCellAddress(b.address);
  if (!left.ok || !right.ok) return 0;
  return left.row - right.row || left.column - right.column;
}

describe('scenario run against a fresh load', () => {
  // returns the results of the same request on a fresh load of the original model, in a finite non-negative duration
  it('Feature: workbook-import-formula-runner, Property 9: A scenario run equals the same run on a fresh load', () => {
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
    let afterEarlierRuns = 0;
    let lookupOutputs = 0;
    let matchEmptyTextOutputs = 0;

    fc.assert(
      fc.property(arbScenario, ({ model, earlier, request }) => {
        const active = new FormulaEngine();
        if (active.load(model).status !== 'loaded') {
          skippedPartial += 1;
          return;
        }
        for (const before of earlier) active.run(before);
        if (earlier.length > 0) afterEarlierRuns += 1;
        const outcome = active.run(request);

        // The fresh engine: a new facade, a load of the original model, nothing run on it before,
        // then the same request (7.4).
        const fresh = new FormulaEngine();
        expect(fresh.load(model).status).toBe('loaded');
        const reference = fresh.run(request);
        expect(outcome.results).toEqual(reference.results);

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
          const sheet = model.sheets.find((s) => s.name.toLowerCase() === output.sheet.toLowerCase());
          const cell = sheet?.cells.find((c) => c.address === canonicalOf(output.address));
          if (cell?.kind === 'formula' && LOOKUP_FORMULA.test(cell.formula)) lookupOutputs += 1;
          if (actual?.kind === 'cannotTest' && actual.reasons.some((r) => r.type === 'matchEmptyText')) {
            matchEmptyTextOutputs += 1;
          }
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
    expect(afterEarlierRuns).toBeGreaterThan(0);
    expect(lookupOutputs).toBeGreaterThan(0);
    expect(matchEmptyTextOutputs).toBeGreaterThan(0);
  }, 120_000);

  // PR #30 review round 2, should fix 7: a sheet whose seed addresses all hold formulas has no
  // constant cell, and the generator still builds a request (with no inputs) for it.
  it('builds a request with no inputs for a workbook with no constant cell', () => {
    const model = withSeeds({
      fileName: 'p9.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'S',
          visibility: 'visible',
          cells: SEED_ADDRESSES.map((address) => ({ address, kind: 'formula', formula: '1+1' }) as CellModel),
        },
      ],
      names: [],
      externalLinks: [],
    });
    const requests = fc.sample(arbRequestFor(model), { seed: 9, numRuns: 20 });
    for (const request of requests) expect(request.inputs).toEqual([]);
    expect(requests.some((request) => request.outputs.length > 0)).toBe(true);
  });

  // The named example of the design (Property 9): the mark depends on a load-time value, so the run
  // keeps it, the same as the run on a fresh load, while a model with the input built in loses it.
  it('keeps a load-time matchEmptyText mark when a run changes the cell the mode reads', () => {
    const modelWith = (c1: number): WorkbookModel => ({
      fileName: 'p9.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'S',
          visibility: 'visible',
          cells: [
            { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
            { address: 'B1', kind: 'formula', formula: 'MATCH(2,A1:A3,H1)' },
            { address: 'C1', kind: 'constant', value: { type: 'number', value: c1 } },
            { address: 'H1', kind: 'formula', formula: 'IF(C1=0,"",0)' },
            { address: 'A2', kind: 'constant', value: { type: 'number', value: 2 } },
            { address: 'A3', kind: 'constant', value: { type: 'number', value: 3 } },
          ],
        },
      ],
      names: [],
      externalLinks: [],
    });
    const request: ScenarioRequest = { inputs: [{ sheet: 'S', address: 'C1', value: 1 }], outputs: [{ sheet: 'S', address: 'B1' }] };

    const active = new FormulaEngine();
    expect(active.load(modelWith(0)).status).toBe('loaded');
    const outcome = active.run(request);
    expect(outcome.results).toEqual([{ kind: 'cannotTest', reasons: [{ type: 'matchEmptyText' }] }]);

    const fresh = new FormulaEngine();
    expect(fresh.load(modelWith(0)).status).toBe('loaded');
    expect(fresh.run(request).results).toEqual(outcome.results);

    const builtIn = new FormulaEngine();
    expect(builtIn.load(modelWith(1)).status).toBe('loaded');
    expect(builtIn.run({ inputs: [], outputs: request.outputs }).results).toEqual([{ kind: 'value', value: 2 }]);
  });
});
