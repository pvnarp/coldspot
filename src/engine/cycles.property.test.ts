import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { circularReferenceFinding, errorValueFinding } from '../model/findings';
import type { Finding } from '../model/findings';
import type { CellResult } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FormulaEngine } from './FormulaEngine';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. Expected results are written here from the spreadsheet meaning of each formula, not
// read from the analysis. The "cycles removed" reference is a second workbook in which every cycle
// cell is a constant.

interface Group {
  size: number;
  // Index of the member that also calls an unsupported function (so it carries a mark), or none.
  markedMember: number | undefined;
}

type DependentKind = 'plain' | 'iferrorValue' | 'iferrorNA';

interface Dependent {
  group: number;
  member: number;
  kind: DependentKind;
}

interface Plan {
  groups: Group[];
  dependents: Dependent[];
  freeConstants: number[]; // values of K1..K3
  free: { constant: number; factor: number }[]; // J row i = K{constant+1}*factor+1
}

const arbPlan: fc.Arbitrary<Plan> = fc
  .record({
    groups: fc.array(
      fc.record({
        size: fc.integer({ min: 1, max: 4 }),
        // freq 2: half the cycles are unmarked. With the default (one in six unmarked), the reach
        // floors below for dependents of unmarked cycles failed on 263 of 400 seeds; with freq 2,
        // on none of 400 (smallest count 40).
        markedMember: fc.option(fc.nat({ max: 3 }), { nil: undefined, freq: 2 }),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    dependentSeeds: fc.array(
      fc.record({
        group: fc.nat({ max: 3 }),
        member: fc.nat({ max: 3 }),
        kind: fc.constantFrom<DependentKind>('plain', 'iferrorValue', 'iferrorNA'),
      }),
      { minLength: 0, maxLength: 6 },
    ),
    freeConstants: fc.tuple(fc.integer({ min: -50, max: 50 }), fc.integer({ min: -50, max: 50 }), fc.integer({ min: -50, max: 50 })),
    free: fc.array(
      fc.record({ constant: fc.nat({ max: 2 }), factor: fc.integer({ min: -5, max: 5 }) }),
      { minLength: 1, maxLength: 4 },
    ),
  })
  .map((raw): Plan => {
    const groups = raw.groups.map((g): Group => ({
      size: g.size,
      markedMember: g.markedMember === undefined ? undefined : g.markedMember % g.size,
    }));
    return {
      groups,
      dependents: raw.dependentSeeds.map((d): Dependent => {
        const group = d.group % groups.length;
        return { group, member: d.member % (groups[group] as Group).size, kind: d.kind };
      }),
      freeConstants: [...raw.freeConstants],
      free: raw.free,
    };
  });

function cycleAddress(group: number, member: number): string {
  return `${String.fromCharCode(65 + group)}${member + 1}`;
}

function cycleFormula(plan: Plan, group: number, member: number): string {
  const g = plan.groups[group] as Group;
  const next = cycleAddress(group, (member + 1) % g.size);
  return g.markedMember === member ? `${next}+1+INDIRECT("Z99")` : `${next}+1`;
}

function dependentFormula(plan: Plan, d: Dependent): string {
  const target = cycleAddress(d.group, d.member);
  if (d.kind === 'plain') return `${target}+1`;
  if (d.kind === 'iferrorValue') return `IFERROR(${target},7)`;
  return `IFERROR(${target},NA())`;
}

function constantCells(plan: Plan): CellModel[] {
  return plan.freeConstants.map((value, i): CellModel => ({
    address: `K${i + 1}`,
    kind: 'constant',
    value: { type: 'number', value },
  }));
}

function freeCells(plan: Plan): CellModel[] {
  return plan.free.map((spec, i): CellModel => ({
    address: `J${i + 1}`,
    kind: 'formula',
    formula: `K${spec.constant + 1}*${spec.factor}+1`,
  }));
}

function modelOf(cells: CellModel[]): WorkbookModel {
  return {
    fileName: 'cycles.xlsx',
    date1904: false,
    sheets: [{ name: 'Data', visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}

function withCycles(plan: Plan): WorkbookModel {
  const cells: CellModel[] = [];
  plan.groups.forEach((g, gi) => {
    for (let m = 0; m < g.size; m += 1) {
      cells.push({ address: cycleAddress(gi, m), kind: 'formula', formula: cycleFormula(plan, gi, m) });
    }
  });
  plan.dependents.forEach((d, i) => {
    cells.push({ address: `H${i + 1}`, kind: 'formula', formula: dependentFormula(plan, d) });
  });
  cells.push(...freeCells(plan), ...constantCells(plan));
  return modelOf(cells);
}

// The same workbook with every cycle cell replaced by a constant and no dependents of cycles.
function withoutCycles(plan: Plan): WorkbookModel {
  const cells: CellModel[] = [];
  plan.groups.forEach((g, gi) => {
    for (let m = 0; m < g.size; m += 1) {
      cells.push({ address: cycleAddress(gi, m), kind: 'constant', value: { type: 'number', value: 0 } });
    }
  });
  cells.push(...freeCells(plan), ...constantCells(plan));
  return modelOf(cells);
}

describe('cycles', () => {
  // Feature: workbook-import-formula-runner, Property 19: Cycles are reported completely and do not block other cells
  it('reports each planted cycle in full, returns the right result for cells in and next to cycles, and leaves other cells as they are', () => {
    let runs = 0;
    let groupsSeen = 0;
    let selfCycles = 0;
    let longCycles = 0;
    let markedCycleCells = 0;
    let unmarkedGroups = 0;
    let dependentsSeen = 0;
    const kindsSeen = { markedDependent: 0, plain: 0, iferrorValue: 0, iferrorNA: 0 };
    let freeSeen = 0;

    fc.assert(
      fc.property(arbPlan, (plan) => {
        runs += 1;
        const model = withCycles(plan);
        const engine = new FormulaEngine();
        const outcome = engine.load(model);
        expect(outcome.status).toBe('loaded');
        if (outcome.status !== 'loaded') return;

        // 10.3: one circularReference Finding per group, naming every cell of that group (marked
        // cells too), the groups in tab, row, column order of their first cell.
        const expectedCircular: Finding[] = plan.groups.map((g, gi) => {
          const cells: { cell: { sheet: string; address: string }; formula: string }[] = [];
          for (let m = 0; m < g.size; m += 1) {
            cells.push({
              cell: { sheet: 'Data', address: cycleAddress(gi, m) },
              formula: cycleFormula(plan, gi, m),
            });
          }
          // Members in row order (rows 1..size of one column).
          return circularReferenceFinding(cells);
        });
        const circular = outcome.findings.filter((x) => x.kind === 'circularReference');
        expect(circular).toEqual(expectedCircular);
        // The members read from the Findings themselves and compared with the plan (10.3), not only
        // through the constructor that the analysis also uses (PR #30 review round 1, should fix 7).
        expect(
          circular.map((x) => (x.kind === 'circularReference' ? x.cells.map((c) => `${c.cell.sheet}!${c.cell.address}`) : [])),
        ).toEqual(plan.groups.map((g, gi) => Array.from({ length: g.size }, (_, m) => `Data!${cycleAddress(gi, m)}`)));

        const groupMarked = plan.groups.map((g) => g.markedMember !== undefined);

        // 10.3: an unmarked dependent of a cycle gets an errorValue Finding only when it shows an
        // error. A cell in a cycle gets none. A marked dependent gets none.
        const expectedErrors: Finding[] = [];
        plan.dependents.forEach((d, i) => {
          if (groupMarked[d.group] === true) return;
          const cell = { sheet: 'Data', address: `H${i + 1}` };
          if (d.kind === 'plain') expectedErrors.push(errorValueFinding(cell, dependentFormula(plan, d), '#CYCLE!'));
          if (d.kind === 'iferrorNA') expectedErrors.push(errorValueFinding(cell, dependentFormula(plan, d), '#N/A'));
        });
        expect(outcome.findings.filter((x) => x.kind === 'errorValue')).toEqual(expectedErrors);
        const expectedCodes: [string, string][] = [];
        plan.dependents.forEach((d, i) => {
          if (groupMarked[d.group] === true) return;
          if (d.kind === 'plain') expectedCodes.push([`H${i + 1}`, '#CYCLE!']);
          if (d.kind === 'iferrorNA') expectedCodes.push([`H${i + 1}`, '#N/A']);
        });
        expect(outcome.findings.flatMap((x) => (x.kind === 'errorValue' ? [[x.cell.address, x.code]] : []))).toEqual(
          expectedCodes,
        );

        // 10.4: scenario results. Outputs: every cycle cell, every dependent, every free cell.
        const outputs: { sheet: string; address: string }[] = [];
        const expected: ((r: CellResult) => void)[] = [];
        plan.groups.forEach((g, gi) => {
          for (let m = 0; m < g.size; m += 1) {
            outputs.push({ sheet: 'Data', address: cycleAddress(gi, m) });
            const marked = g.markedMember === m;
            expected.push((r) => {
              if (marked) expect(r.kind).toBe('cannotTest');
              else if (groupMarked[gi] === true) expect(r.kind).toBe('cannotTest');
              else expect(r).toEqual({ kind: 'error', code: '#CYCLE!' });
            });
          }
        });
        plan.dependents.forEach((d, i) => {
          outputs.push({ sheet: 'Data', address: `H${i + 1}` });
          expected.push((r) => {
            if (groupMarked[d.group] === true) expect(r.kind).toBe('cannotTest');
            else if (d.kind === 'plain') expect(r).toEqual({ kind: 'error', code: '#CYCLE!' });
            else if (d.kind === 'iferrorValue') expect(r).toEqual({ kind: 'value', value: 7 });
            else expect(r).toEqual({ kind: 'error', code: '#N/A' });
          });
        });
        plan.free.forEach((spec, i) => {
          outputs.push({ sheet: 'Data', address: `J${i + 1}` });
          const value = (plan.freeConstants[spec.constant] as number) * spec.factor + 1;
          expected.push((r) => expect(r).toEqual({ kind: 'value', value }));
        });

        const { results } = engine.run({ inputs: [], outputs });
        expect(results).toHaveLength(outputs.length);
        expected.forEach((check, i) => check(results[i] as CellResult));

        // 10.5: every free cell has the value it has in the workbook with the cycles removed.
        const reference = new FormulaEngine();
        expect(reference.load(withoutCycles(plan)).status).toBe('loaded');
        const freeOutputs = plan.free.map((_, i) => ({ sheet: 'Data', address: `J${i + 1}` }));
        const refResults = reference.run({ inputs: [], outputs: freeOutputs }).results;
        const freeResults = results.slice(results.length - plan.free.length);
        expect(freeResults).toEqual(refResults);

        // Counters, so the generators' reach is checked below.
        groupsSeen += plan.groups.length;
        plan.groups.forEach((g, gi) => {
          if (g.size === 1) selfCycles += 1;
          if (g.size >= 3) longCycles += 1;
          if (groupMarked[gi] === true) markedCycleCells += 1;
          else unmarkedGroups += 1;
        });
        dependentsSeen += plan.dependents.length;
        for (const d of plan.dependents) {
          if (groupMarked[d.group] === true) kindsSeen.markedDependent += 1;
          else kindsSeen[d.kind] += 1;
        }
        freeSeen += plan.free.length;
      }),
      { numRuns: 150 },
    );

    // A fixed example from the requirements: IFERROR over a self-referencing cell shows 0.
    const fixed = new FormulaEngine();
    const loaded = fixed.load(
      modelOf([
        { address: 'A1', kind: 'formula', formula: 'A1+1' },
        { address: 'B1', kind: 'formula', formula: 'IFERROR(A1,0)' },
      ]),
    );
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.findings).toEqual([
        circularReferenceFinding([{ cell: { sheet: 'Data', address: 'A1' }, formula: 'A1+1' }]),
      ]);
    }
    expect(
      fixed.run({
        inputs: [],
        outputs: [
          { sheet: 'Data', address: 'A1' },
          { sheet: 'Data', address: 'B1' },
        ],
      }).results,
    ).toEqual([
      { kind: 'error', code: '#CYCLE!' },
      { kind: 'value', value: 0 },
    ]);

    expect(runs).toBeGreaterThanOrEqual(100);
    expect(groupsSeen).toBeGreaterThan(100);
    expect(selfCycles).toBeGreaterThan(30);
    expect(longCycles).toBeGreaterThan(30);
    expect(markedCycleCells).toBeGreaterThan(30);
    expect(unmarkedGroups).toBeGreaterThan(30);
    expect(dependentsSeen).toBeGreaterThan(100);
    expect(kindsSeen.markedDependent).toBeGreaterThan(10);
    expect(kindsSeen.plain).toBeGreaterThan(20);
    expect(kindsSeen.iferrorValue).toBeGreaterThan(20);
    expect(kindsSeen.iferrorNA).toBeGreaterThan(20);
    expect(freeSeen).toBeGreaterThan(100);
  }, 120_000);
});
