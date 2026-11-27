import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Finding } from '../model/findings';
import type { CellModel, DefinedNameModel, SheetModel, WorkbookModel } from '../model/workbook';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';

const SHEET_NAMES = ['S', 'T'] as const;

function workbook(sheets: SheetModel[], names: DefinedNameModel[]): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names, externalLinks: [] };
}

function formulaCell(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}

function valueAt(loaded: LoadedWorkbook, sheetName: string, row: number): unknown {
  const sheet = loaded.engine.sheetId(sheetName);
  if (sheet === undefined) throw new Error('missing sheet ' + sheetName);
  return loaded.engine.cellValue({ sheet, row, col: 0 });
}

// Direct dependents of the built-in name. `@` is the spelling of TRUE or FALSE. The expected value
// is written from the meaning of the formula, not read from the engine.
interface Direct {
  text: string;
  expected: (b: boolean) => number | boolean;
}

const DIRECT: Direct[] = [
  { text: '@', expected: (b) => b },
  { text: 'IF(@,1,2)', expected: (b) => (b ? 1 : 2) },
  { text: 'NOT(@)', expected: (b) => !b },
  { text: '@+1', expected: (b) => (b ? 2 : 1) },
  { text: 'AND(@,TRUE())', expected: (b) => b },
];

// Dependents of an earlier cell `P`, one row below it.
const CHAIN = ['IF(P,1,2)', 'NOT(P)', 'P&"x"', 'N(P)+1'];

function arbSpelling(word: 'TRUE' | 'FALSE'): fc.Arbitrary<string> {
  return fc
    .array(fc.boolean(), { minLength: word.length, maxLength: word.length })
    .map((flags) => [...word].map((ch, i) => (flags[i] === true ? ch : ch.toLowerCase())).join(''));
}

interface SheetPlan {
  direct: { shape: Direct; b: boolean; spelling: string }[];
  chain: { op: string; crossSheet: boolean }[];
}

const arbDirect = fc
  .record({ shape: fc.constantFrom(...DIRECT), b: fc.boolean() })
  .chain((base) =>
    arbSpelling(base.b ? 'TRUE' : 'FALSE').map((spelling) => ({ ...base, spelling })),
  );

const arbPlan: fc.Arbitrary<SheetPlan> = fc.record({
  direct: fc.array(arbDirect, { minLength: 1, maxLength: 4 }),
  chain: fc.array(
    fc.record({ op: fc.constantFrom(...CHAIN), crossSheet: fc.boolean() }),
    { minLength: 0, maxLength: 4 },
  ),
});

// Definitions: any letter case, workbook or sheet scope, and a stored text drawn from a fixed list
// of shapes (numbers, references to a cell that depends on the name or to a missing sheet, quoted
// text, a formula, text that cannot be read) or generated: integers, doubles, quoted text with
// generated content (a quote inside it is doubled) and references to generated cells.
const DEFINITION_TEXTS = [
  '0',
  '1',
  '7',
  'S!$A$1',
  'T!$A$1',
  'S!$A$2',
  '"text"',
  '""',
  '"TRUE"',
  '"=1+1"',
  'SUM(1,2)',
  '1+',
  'Unknown!$A$1',
];

const arbReference: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...DEFINITION_TEXTS),
  fc.integer({ min: -100000, max: 100000 }).map(String),
  fc.double({ noNaN: true, noDefaultInfinity: true }).map(String),
  fc.string({ maxLength: 20 }).map((content) => '"' + content.split('"').join('""') + '"'),
  fc
    .tuple(
      fc.constantFrom('S', 'T', 'Unknown'),
      fc.constantFrom('A', 'B', 'C', 'D', 'E'),
      fc.integer({ min: 1, max: 30 }),
    )
    .map(([sheet, column, row]) => `${sheet}!$${column}$${String(row)}`),
);

const arbDefinition: fc.Arbitrary<DefinedNameModel> = fc
  .boolean()
  .chain((isTrue) =>
    fc.record({
      name: arbSpelling(isTrue ? 'TRUE' : 'FALSE'),
      scope: fc.constantFrom<string | null>(null, ...SHEET_NAMES),
      reference: arbReference,
    }),
  );

interface Generated {
  plans: SheetPlan[];
  definitions: DefinedNameModel[];
}

const arbGenerated: fc.Arbitrary<Generated> = fc.record({
  plans: fc.array(arbPlan, { minLength: 2, maxLength: 2 }),
  definitions: fc.array(arbDefinition, { minLength: 1, maxLength: 4 }),
});

interface Built {
  sheets: SheetModel[];
  // Per sheet name, rows (0-based) of the direct cells with the value they must have.
  directExpected: { sheet: string; row: number; expected: number | boolean }[];
  rows: { sheet: string; row: number }[];
}

function build(plans: SheetPlan[]): Built {
  const directExpected: Built['directExpected'] = [];
  const rows: Built['rows'] = [];
  const sheets = SHEET_NAMES.map((name, index): SheetModel => {
    const plan = plans[index];
    const cells: CellModel[] = [];
    if (plan === undefined) return { name, visibility: 'visible', cells };
    plan.direct.forEach((d, i) => {
      cells.push(formulaCell('A' + String(i + 1), d.shape.text.split('@').join(d.spelling)));
      directExpected.push({ sheet: name, row: i, expected: d.shape.expected(d.b) });
      rows.push({ sheet: name, row: i });
    });
    const first = plan.direct.length;
    plan.chain.forEach((c, i) => {
      const row = first + i;
      // The first chain cell reads the other sheet's first cell when asked; the others read the row above.
      const other = SHEET_NAMES[1 - index];
      const prior =
        c.crossSheet && other !== undefined ? other + '!A1' : 'A' + String(row);
      cells.push(formulaCell('A' + String(row + 1), c.op.split('P').join(prior)));
      rows.push({ sheet: name, row });
    });
    return { name, visibility: 'visible', cells };
  });
  return { sheets, directExpected, rows };
}

function upper(name: string): 'TRUE' | 'FALSE' {
  return name.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
}

// The expected Finding, written here from the generated definition and not from the loader's or
// the model's builder: the name in capitals, the scope as generated, and the message text.
function expectedFinding(definition: DefinedNameModel): Finding {
  const name = upper(definition.name);
  const where = definition.scope === null ? '' : ` on sheet "${definition.scope}"`;
  return {
    kind: 'nameConflict',
    name,
    scope: definition.scope,
    message: `This file defines the name ${name}${where}. Coldspot uses its own boolean meaning of ${name} instead.`,
  };
}

describe('workbook names TRUE and FALSE', () => {
  // keeps every dependent value equal to the workbook without the definitions and reports each definition once
  it('Feature: workbook-import-formula-runner, Property 8: Workbook names TRUE and FALSE do not change results', () => {
    const seen = { workbookScope: 0, sheetScope: 0, trueDef: 0, falseDef: 0, mixedCase: 0, cross: 0, runs: 0 };
    fc.assert(
      fc.property(arbGenerated, (g) => {
        seen.runs += 1;
        for (const d of g.definitions) {
          if (d.scope === null) seen.workbookScope += 1;
          else seen.sheetScope += 1;
          if (upper(d.name) === 'TRUE') seen.trueDef += 1;
          else seen.falseDef += 1;
          if (d.name !== d.name.toUpperCase() && d.name !== d.name.toLowerCase()) seen.mixedCase += 1;
        }
        for (const p of g.plans) seen.cross += p.chain.filter((c) => c.crossSheet).length;

        const built = build(g.plans);
        const withNames = loadWorkbook(workbook(built.sheets, g.definitions));
        const without = loadWorkbook(workbook(built.sheets, []));
        try {
          for (const r of built.rows) {
            expect(valueAt(withNames, r.sheet, r.row)).toEqual(valueAt(without, r.sheet, r.row));
          }
          for (const d of built.directExpected) {
            expect(valueAt(withNames, d.sheet, d.row)).toEqual(d.expected);
          }
          const expectedFindings: Finding[] = g.definitions.map(expectedFinding);
          expect(withNames.findings).toEqual(expectedFindings);
          expect(withNames.names).toEqual([]);
          expect(without.findings).toEqual([]);
        } finally {
          withNames.engine.destroy();
          without.engine.destroy();
        }
      }),
      { numRuns: 150 },
    );
    // The generator reached both scopes, both names, mixed letter case and dependents across sheets.
    expect(seen.runs).toBeGreaterThanOrEqual(100);
    expect(seen.workbookScope).toBeGreaterThan(20);
    expect(seen.sheetScope).toBeGreaterThan(20);
    expect(seen.trueDef).toBeGreaterThan(20);
    expect(seen.falseDef).toBeGreaterThan(20);
    expect(seen.mixedCase).toBeGreaterThan(20);
    expect(seen.cross).toBeGreaterThan(20);
  });

  // PR #28 review round 2, should fix 7: the expected Finding is built in this file, so a loader or
  // model regression that drops the scope of a sheet-local TRUE cannot change both sides.
  it('PR #28 review round 2, should fix 7: a sheet-local TRUE keeps its scope and message in the finding', () => {
    const definition: DefinedNameModel = { name: 'tRuE', scope: 'T', reference: '"x"' };
    const loaded = loadWorkbook(workbook([{ name: 'T', visibility: 'visible', cells: [] }], [definition]));
    try {
      expect(loaded.findings).toEqual([
        {
          kind: 'nameConflict',
          name: 'TRUE',
          scope: 'T',
          message: 'This file defines the name TRUE on sheet "T". Coldspot uses its own boolean meaning of TRUE instead.',
        },
      ]);
      expect(loaded.findings).toEqual([expectedFinding(definition)]);
    } finally {
      loaded.engine.destroy();
    }
  });

  // The 6.3 example. Only TRUE and FALSE are defined in this workbook, so no ordinary name is
  // present; the property above also generates its definitions without any ordinary name.
  it('TRUE or FALSE override (6.3)', () => {
    const cells: CellModel[] = [
      formulaCell('A1', 'TRUE'),
      formulaCell('A2', 'IF(TRUE,1,2)'),
      formulaCell('A3', 'A2+1'),
    ];
    const sheets: SheetModel[] = [{ name: 'S', visibility: 'visible', cells }];
    const definitions: DefinedNameModel[] = [
      { name: 'TRUE', scope: null, reference: '0' },
      { name: 'FALSE', scope: 'S', reference: '1' },
    ];
    const withNames = loadWorkbook(workbook(sheets, definitions));
    const without = loadWorkbook(workbook(sheets, []));
    try {
      for (const row of [0, 1, 2]) {
        expect(valueAt(withNames, 'S', row)).toEqual(valueAt(without, 'S', row));
      }
      expect([0, 1, 2].map((row) => valueAt(withNames, 'S', row))).toEqual([true, 1, 2]);
      expect(withNames.findings).toEqual([
        {
          kind: 'nameConflict',
          name: 'TRUE',
          scope: null,
          message: 'This file defines the name TRUE. Coldspot uses its own boolean meaning of TRUE instead.',
        },
        {
          kind: 'nameConflict',
          name: 'FALSE',
          scope: 'S',
          message:
            'This file defines the name FALSE on sheet "S". Coldspot uses its own boolean meaning of FALSE instead.',
        },
      ]);
    } finally {
      withNames.engine.destroy();
      without.engine.destroy();
    }
  });
});
