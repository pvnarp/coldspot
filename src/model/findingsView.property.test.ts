import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { runFixedSample } from '../testing/fixedSample';
import {
  cannotTestFinding,
  circularReferenceFinding,
  errorValueFinding,
  externalLinkFinding,
  lookupWarningFinding,
  macrosFinding,
  nameConflictFinding,
  pivotTableFinding,
  type CannotTestReason,
  type CellRef,
  type ErrorCode,
  type Finding,
} from './findings';
import { buildFindingsView, NO_FINDINGS_MESSAGE } from './findingsView';
import { describePartialLoad, type PartialLoadMessage } from './summary';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. The expected view is written here from the property and from the design text (14.3:
// fixed group order; 9.2: reason order), not from buildFindingsView. The expectation is built
// from a copy of the input made before the call. Two readings where the design is silent: cells
// of the cannot test group stay in the order in which they first appear, and two reasons of the
// same rank and the same name keep their input order.

// Group order of 14.3.
const GROUP_ORDER = [
  'cannotTest',
  'lookupWarning',
  'errorValue',
  'circularReference',
  'nameConflict',
  'outOfScope',
] as const;

// The reason order of 9.2, written out again here.
const REASON_ORDER: readonly CannotTestReason['type'][] = [
  'unparsable',
  'arrayFormula',
  'unsupportedFunction',
  'unsupportedViaName',
  'externalFile',
  'unusableName',
  'circularName',
  'unusableViaName',
  'volatile',
  'volatileViaName',
  'matchEmptyText',
  'oneCellLookup',
  'upstream',
];

function nameOf(reason: CannotTestReason): string {
  switch (reason.type) {
    case 'unsupportedViaName':
    case 'unusableName':
    case 'circularName':
    case 'unusableViaName':
    case 'volatileViaName':
      return reason.name.toLowerCase();
    case 'externalFile':
      return (reason.file ?? 'another file').toLowerCase();
    default:
      return '';
  }
}

function byNineTwo(a: CannotTestReason, b: CannotTestReason): number {
  const rank = REASON_ORDER.indexOf(a.type) - REASON_ORDER.indexOf(b.type);
  if (rank !== 0) return rank;
  const x = nameOf(a);
  const y = nameOf(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

type CannotTest = Extract<Finding, { kind: 'cannotTest' }>;

// Expected rows of the cannot test group: cells in first-seen order, reasons of a cell in the
// order of 9.2.
function expectedCannotTestRows(list: readonly CannotTest[]): unknown[] {
  const cells: string[] = [];
  for (const f of list) {
    const key = `${f.cell.sheet}|${f.cell.address}`;
    if (!cells.includes(key)) cells.push(key);
  }
  const rows: unknown[] = [];
  for (const key of cells) {
    const own = list
      .filter((f) => `${f.cell.sheet}|${f.cell.address}` === key)
      .sort((a, b) => byNineTwo(a.reason, b.reason));
    for (const f of own) {
      rows.push({
        sheet: f.cell.sheet,
        address: f.cell.address,
        formula: f.formula,
        message: f.message,
        reason: f.reason,
      });
    }
  }
  return rows;
}

function expectedGroups(findings: readonly Finding[]): unknown[] {
  const groups: unknown[] = [];
  for (const kind of GROUP_ORDER) {
    let rows: unknown[] = [];
    if (kind === 'cannotTest') {
      rows = expectedCannotTestRows(findings.filter((f): f is CannotTest => f.kind === 'cannotTest'));
    }
    for (const f of findings) {
      if (f.kind !== kind) continue;
      if (f.kind === 'lookupWarning' || f.kind === 'errorValue') {
        rows.push({ sheet: f.cell.sheet, address: f.cell.address, formula: f.formula, message: f.message });
      } else if (f.kind === 'circularReference') {
        rows.push({
          cells: f.cells.map((c) => ({ sheet: c.cell.sheet, address: c.cell.address, formula: c.formula })),
          message: f.message,
        });
      } else if (f.kind === 'nameConflict') {
        rows.push({ name: f.name, scope: f.scope, message: f.message });
      } else if (f.kind === 'outOfScope') {
        rows.push(
          f.sheet === undefined
            ? { feature: f.feature, message: f.message }
            : { feature: f.feature, sheet: f.sheet, message: f.message },
        );
      }
    }
    if (rows.length > 0) groups.push({ kind, rows });
  }
  return groups;
}

// Sheet names, addresses and formulas come from small pools so that cells collide often and no
// pool text can look like pass wording.
const arbCell: fc.Arbitrary<CellRef> = fc.record({
  sheet: fc.constantFrom('Data', 'Q1 Plan'),
  address: fc.constantFrom('A1', 'B2', 'C3'),
}, { noNullPrototype: true });
const arbFormula = fc.constantFrom('NOW()', 'B2+1', 'LOOKUP(1,C1:C3)', '1/0');
const arbName = fc.constantFrom('Zed', 'alpha', 'Beta', 'beta', 'Rate');
const arbFunctions = fc.uniqueArray(fc.constantFrom('NOW', 'RAND', 'RANK', 'TODAY'), {
  minLength: 1,
  maxLength: 2,
});

const arbReason: fc.Arbitrary<CannotTestReason> = fc.oneof(
  fc.constant<CannotTestReason>({ type: 'unparsable' }),
  fc.constant<CannotTestReason>({ type: 'arrayFormula' }),
  arbFunctions.map((functions): CannotTestReason => ({ type: 'unsupportedFunction', functions })),
  fc
    .tuple(arbName, arbFunctions)
    .map(([name, functions]): CannotTestReason => ({ type: 'unsupportedViaName', name, functions })),
  fc
    .constantFrom<string | null>('Budget.xlsx', 'costs.xlsx', null)
    .map((file): CannotTestReason => ({ type: 'externalFile', file })),
  arbName.map((name): CannotTestReason => ({ type: 'unusableName', name })),
  arbName.map((name): CannotTestReason => ({ type: 'circularName', name })),
  fc
    .tuple(arbName, fc.uniqueArray(arbName, { minLength: 1, maxLength: 2 }))
    .map(([name, unusable]): CannotTestReason => ({ type: 'unusableViaName', name, unusable })),
  arbFunctions.map((functions): CannotTestReason => ({ type: 'volatile', functions })),
  fc
    .tuple(arbName, arbFunctions)
    .map(([name, functions]): CannotTestReason => ({ type: 'volatileViaName', name, functions })),
  fc.constant<CannotTestReason>({ type: 'matchEmptyText' }),
  fc.constant<CannotTestReason>({ type: 'oneCellLookup' }),
  arbCell.map((upstream): CannotTestReason => ({ type: 'upstream', upstream })),
);

const ERROR_CODES: readonly ErrorCode[] = ['#DIV/0!', '#VALUE!', '#N/A', '#REF!'];

const arbFinding: fc.Arbitrary<Finding> = fc.oneof(
  { weight: 4, arbitrary: fc.tuple(arbCell, arbFormula, arbReason).map(([c, f, r]) => cannotTestFinding(c, f, r)) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(arbCell, arbFormula, fc.uniqueArray(fc.constantFrom('LOOKUP', 'VLOOKUP', 'MATCH'), { minLength: 1, maxLength: 2 }))
      .map(([c, f, fns]) => lookupWarningFinding(c, f, fns)),
  },
  {
    weight: 2,
    arbitrary: fc
      .tuple(arbCell, arbFormula, fc.constantFrom(...ERROR_CODES))
      .map(([c, f, code]) => errorValueFinding(c, f, code)),
  },
  {
    weight: 1,
    arbitrary: fc
      .array(fc.record({ cell: arbCell, formula: arbFormula }, { noNullPrototype: true }), { minLength: 1, maxLength: 3 })
      .map((cells) => circularReferenceFinding(cells)),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.constantFrom<'TRUE' | 'FALSE'>('TRUE', 'FALSE'), fc.constantFrom<string | null>(null, 'Data'))
      .map(([name, scope]) => nameConflictFinding(name, scope)),
  },
  {
    weight: 1,
    arbitrary: fc.oneof(
      fc.constant(macrosFinding()),
      fc.constant(externalLinkFinding()),
      fc.constantFrom<string | undefined>(undefined, 'Data', 'Q1 Plan').map((s) => pivotTableFinding(s)),
    ),
  },
);

const arbPartialLoad: fc.Arbitrary<PartialLoadMessage | null> = fc.oneof(
  fc.constant<PartialLoadMessage | null>(null),
  fc
    .constantFrom<'too_large' | 'duplicate_name' | 'out_of_range'>('too_large', 'duplicate_name', 'out_of_range')
    .map((reason): PartialLoadMessage | null => describePartialLoad('book.xlsx', [{ name: 'Big', reason }])),
);

const arbCase = fc.record({
  findings: fc.array(arbFinding, { maxLength: 14 }),
  partialLoad: arbPartialLoad,
}, { noNullPrototype: true });

interface Tally {
  runs: number;
  empty: number;
  withPartial: number;
  cellInTwoKinds: number;
  cellWithSeveralReasons: number;
  kindsSeen: Set<string>;
}

const PASS_WORDING = /\bpass|\bsuccess|\bsucceed|\ball clear\b|\bok\b/i;

function check(tally: Tally | null, input: { findings: Finding[]; partialLoad: PartialLoadMessage | null }): void {
  // Copies made before the call, so code that changes its input cannot change the expectation.
  const findings = structuredClone(input.findings);
  const partialLoad = structuredClone(input.partialLoad);
  const view = buildFindingsView(input.findings, input.partialLoad);

  // Exact shape, exact group order, exact rows (one row per reason, in the order of 9.2).
  expect(Object.keys(view)).toStrictEqual(['partialLoad', 'groups', 'emptyMessage']);
  expect(view.groups).toStrictEqual(expectedGroups(findings));
  expect(view.partialLoad).toStrictEqual(partialLoad);
  expect(view.emptyMessage).toBe(findings.length === 0 ? NO_FINDINGS_MESSAGE : null);

  // Every Finding in exactly one group: the rows add up to the Findings, a cell with Findings of
  // two kinds has a row in each group.
  const kinds = view.groups.map((g) => g.kind);
  expect(new Set(kinds).size).toBe(kinds.length);
  expect(view.groups.reduce((n, g) => n + g.rows.length, 0)).toBe(findings.length);
  for (const kind of GROUP_ORDER) {
    const group = view.groups.find((g) => g.kind === kind);
    expect(group?.rows.length ?? 0).toBe(findings.filter((f) => f.kind === kind).length);
  }

  // No pass status and no pass wording, anywhere in the view.
  expect(JSON.stringify(view)).not.toMatch(PASS_WORDING);

  // The input is unchanged.
  expect(input.findings).toStrictEqual(findings);
  expect(input.partialLoad).toStrictEqual(partialLoad);

  if (tally !== null) {
    tally.runs += 1;
    if (findings.length === 0) tally.empty += 1;
    if (partialLoad !== null) tally.withPartial += 1;
    for (const f of findings) tally.kindsSeen.add(f.kind);
    const kindsOfCell = new Map<string, Set<string>>();
    const reasonsOfCell = new Map<string, number>();
    for (const f of findings) {
      if (f.kind !== 'cannotTest' && f.kind !== 'lookupWarning' && f.kind !== 'errorValue') continue;
      const key = `${f.cell.sheet}|${f.cell.address}`;
      const set = kindsOfCell.get(key) ?? new Set<string>();
      set.add(f.kind);
      kindsOfCell.set(key, set);
      if (f.kind === 'cannotTest') reasonsOfCell.set(key, (reasonsOfCell.get(key) ?? 0) + 1);
    }
    if ([...kindsOfCell.values()].some((s) => s.size >= 2)) tally.cellInTwoKinds += 1;
    if ([...reasonsOfCell.values()].some((n) => n >= 2)) tally.cellWithSeveralReasons += 1;
  }
}

describe('Property 28: The Findings view is a complete, passless partition', () => {
  // Feature: workbook-import-formula-runner, Property 28: The Findings view is a complete, passless partition
  it('Feature: workbook-import-formula-runner, Property 28: The Findings view is a complete, passless partition', () => {
    fc.assert(
      fc.property(arbCase, (input) => {
        check(null, input);
      }),
      { numRuns: 300 },
    );

    // Coverage floors, counted over a fixed-seed sample only, so they do not depend on the seed.
    const tally: Tally = {
      runs: 0,
      empty: 0,
      withPartial: 0,
      cellInTwoKinds: 0,
      cellWithSeveralReasons: 0,
      kindsSeen: new Set<string>(),
    };
    runFixedSample(arbCase, 300, (input) => {
      check(tally, input);
    });
    expect(tally.runs).toBe(300);
    expect(tally.empty).toBeGreaterThan(0);
    expect(tally.withPartial).toBeGreaterThan(0);
    expect(tally.cellInTwoKinds).toBeGreaterThan(0);
    expect(tally.cellWithSeveralReasons).toBeGreaterThan(0);
    expect([...tally.kindsSeen].sort()).toStrictEqual([...GROUP_ORDER].sort());
  });
});
