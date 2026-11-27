import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { errorValueFinding } from '../model/findings';
import type { ErrorCode, Finding } from '../model/findings';
import type { CellResult } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FormulaEngine } from './FormulaEngine';
import { runFixedSample } from '../testing/fixedSample';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. The expected code of each formula is written here from the spreadsheet meaning of the
// formula, not read from the engine or from the analysis.

type Code = '#DIV/0!' | '#VALUE!' | '#REF!' | '#N/A' | '#NUM!' | '#NAME?';

// Sheet1!A1 holds 0 and B1 holds the text "x". Each base formula produces the code on its own.
const BASES: readonly { code: Code; formula: string }[] = [
  { code: '#DIV/0!', formula: '1/A1' },
  { code: '#DIV/0!', formula: '5/(A1*2)' },
  { code: '#VALUE!', formula: 'B1+1' },
  { code: '#VALUE!', formula: 'B1*A1' },
  { code: '#REF!', formula: 'NoSuchSheet!A1' },
  { code: '#REF!', formula: 'NoSuchSheet!A1+A1' },
  { code: '#N/A', formula: 'NA()' },
  { code: '#N/A', formula: 'MATCH(7,A1:A1,0)' },
  { code: '#NUM!', formula: 'SQRT(A1-4)' },
  { code: '#NUM!', formula: 'LN(A1)' },
  { code: '#NAME?', formula: 'NoSuchName+1' },
  { code: '#NAME?', formula: 'NoSuchName' },
];

// Wrappers that keep the error code. Each is a spreadsheet identity for an error argument.
const WRAPPERS: readonly ((formula: string) => string)[] = [
  (f) => f,
  (f) => `(${f})`,
  (f) => `-(${f})`,
  (f) => `1+${f}`,
  (f) => `IF(TRUE,${f},0)`,
  (f) => `SUM(${f},1)`,
];

// Formulas that carry a mark and whose engine value is an error of the listed code, or none.
const MARKED: readonly string[] = [
  'VLOOKUP(1,A1,1,FALSE)', // one-cell table, the engine returns #VALUE!
  'VLOOKUP(5,B1,1,FALSE)',
  'HLOOKUP(1,A1,1,FALSE)',
  'INDIRECT("A1")+1/A1', // unsupported function, error under it
  'INDIRECT("A1")+NA()',
  'RAND()+1/A1', // volatile, error under it
  'NOW()+B1',
];

interface Spec {
  base: { code: Code; formula: string };
  wrap: number;
}

interface Plan {
  unmarked: Spec[];
  marked: string[];
  dependents: number; // dependents of marked cells that show an error
}

const arbPlan: fc.Arbitrary<Plan> = fc.record({
  unmarked: fc.array(
    fc.record({ base: fc.constantFrom(...BASES), wrap: fc.nat({ max: WRAPPERS.length - 1 }) }),
    { minLength: 0, maxLength: 8 },
  ),
  marked: fc.array(fc.constantFrom(...MARKED), { minLength: 0, maxLength: 4 }),
  dependents: fc.nat({ max: 2 }),
});

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}

function modelOf(formulas: readonly string[]): WorkbookModel {
  return {
    fileName: 'errors.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          num('A1', 0),
          { address: 'B1', kind: 'constant', value: { type: 'text', value: 'x' } },
          ...formulas.map((formula, index): CellModel => ({ address: `A${index + 2}`, kind: 'formula', formula })),
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
}

function errorFindings(findings: readonly Finding[]): Extract<Finding, { kind: 'errorValue' }>[] {
  return findings.filter((finding): finding is Extract<Finding, { kind: 'errorValue' }> => finding.kind === 'errorValue');
}

interface Tally {
  runs: number;
  unmarkedSeen: number;
  markedSeen: number;
  dependentsSeen: number;
  codes: Set<string>;
}

function newTally(): Tally {
  return { runs: 0, unmarkedSeen: 0, markedSeen: 0, dependentsSeen: 0, codes: new Set() };
}

// Coverage floors are counted over a fixed-seed sample of the same generator, so they do not
// depend on the run's seed (task 18.3). They run through fast-check, so a failure there is shrunk
// (PR #31 review round 1, should fix 3). The random cases below still run every check.
const FLOOR_RUNS = 150;

function checkPlan(tally: Tally, plan: Plan): void {
  tally.runs += 1;
  const unmarkedFormulas = plan.unmarked.map((spec) => (WRAPPERS[spec.wrap] as (f: string) => string)(spec.base.formula));
  const dependentFormulas: string[] = [];
  // A dependent of a marked cell: cell index (in the final list) of each marked cell.
  const formulas = [...unmarkedFormulas, ...plan.marked];
  const markedStart = unmarkedFormulas.length;
  for (let i = 0; i < plan.dependents && plan.marked.length > 0; i += 1) {
    dependentFormulas.push(`A${markedStart + (i % plan.marked.length) + 2}+1/A1`);
  }
  formulas.push(...dependentFormulas);

  const engine = new FormulaEngine();
  const outcome = engine.load(modelOf(formulas));
  expect(outcome.status).toBe('loaded');
  if (outcome.status !== 'loaded') return;
  const found = errorFindings(outcome.findings);

  // 10.1 and 10.6: the Findings are exactly the unmarked error cells, with the exact text.
  const expected = plan.unmarked.map((spec, index) =>
    errorValueFinding(
      { sheet: 'Sheet1', address: `A${index + 2}` },
      unmarkedFormulas[index] as string,
      spec.base.code as ErrorCode,
    ),
  );
  expect(found).toEqual(expected);
  // The cell, formula and code read from the Findings themselves and compared with the plan
  // (10.1, 10.2), not only through the constructor that the analysis also uses (PR #30 review
  // round 1, should fix 7).
  expect(found.map((x) => (x.kind === 'errorValue' ? [x.cell.sheet, x.cell.address, x.formula, x.code] : []))).toEqual(
    plan.unmarked.map((spec, index) => ['Sheet1', `A${index + 2}`, unmarkedFormulas[index], spec.base.code]),
  );
  tally.unmarkedSeen += expected.length;
  for (const spec of plan.unmarked) tally.codes.add(spec.base.code);

  // 10.6: no Finding of kind errorValue for a marked cell or a dependent of one.
  const markedAddresses = new Set<string>();
  for (let i = markedStart; i < formulas.length; i += 1) markedAddresses.add(`A${i + 2}`);
  for (const finding of found) expect(markedAddresses.has(finding.cell.address)).toBe(false);
  tally.markedSeen += plan.marked.length;
  tally.dependentsSeen += dependentFormulas.length;

  // 10.2: the scenario result carries the same code for an unmarked cell, and cannotTest for
  // a marked cell (a mark is never reported as an error value).
  const run = engine.run({
    inputs: [],
    outputs: formulas.map((_, index) => ({ sheet: 'Sheet1', address: `A${index + 2}` })),
  });
  const results: CellResult[] = run.results;
  plan.unmarked.forEach((spec, index) => {
    expect(results[index]).toEqual({ kind: 'error', code: spec.base.code });
  });
  for (let i = markedStart; i < formulas.length; i += 1) {
    expect((results[i] as CellResult).kind).toBe('cannotTest');
  }
}

describe('error values', () => {
  // Feature: workbook-import-formula-runner, Property 18: Error values are reported with their code, and only for unmarked cells
  it('Feature: workbook-import-formula-runner, Property 18: Error values are reported with their code, and only for unmarked cells', () => {
    fc.assert(
      fc.property(arbPlan, (plan) => {
        checkPlan(newTally(), plan);
      }),
      { numRuns: 150 },
    );

    const floor = newTally();
    runFixedSample(arbPlan, FLOOR_RUNS, (plan) => checkPlan(floor, plan));
    const { runs, unmarkedSeen, markedSeen, dependentsSeen, codes } = floor;

    // Fixed examples, so the generator's claim does not rest on random picks alone.
    const fixed = new FormulaEngine();
    const loaded = fixed.load(modelOf(['VLOOKUP(1,A1,1,FALSE)', '1/A1']));
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(errorFindings(loaded.findings)).toEqual([
        errorValueFinding({ sheet: 'Sheet1', address: 'A3' }, '1/A1', '#DIV/0!'),
      ]);
    }
    expect(fixed.run({ inputs: [], outputs: [{ sheet: 'Sheet1', address: 'A3' }] }).results).toEqual([
      { kind: 'error', code: '#DIV/0!' },
    ]);

    // The fixed-seed sample reaches what the property claims.
    expect(runs).toBeGreaterThanOrEqual(100);
    expect(unmarkedSeen).toBeGreaterThan(200);
    expect(markedSeen).toBeGreaterThan(100);
    expect(dependentsSeen).toBeGreaterThan(20);
    expect(codes).toEqual(new Set(['#DIV/0!', '#VALUE!', '#REF!', '#N/A', '#NUM!', '#NAME?']));
  }, 120_000);
});
