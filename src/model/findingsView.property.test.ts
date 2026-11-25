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
// from a copy of the input made before the call.
//
// Changed for PR #35 review round 1: the view is one ordered list of entries, and the partial-load
// entry must be the first of them (blocking). Rows are checked as a multiset per group, and the
// reasons of each cell against the 9.2 order, so a choice the design leaves open (the order of
// cells, ties between equal reasons) is not required (should fix 2). Pass wording is not searched
// for in the workbook's own text, which may hold it (a sheet named Pass Rates): exact rows show
// that the view adds no status or text of its own (should fix 1). The floors count only cases that
// exercise the distinction they name (should fix 3), and partial loads vary their file and sheets
// (should fix 4).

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
  sheet: fc.constantFrom('Data', 'Q1 Plan', 'Pass Rates'),
  address: fc.constantFrom('A1', 'B2', 'C3'),
}, { noNullPrototype: true });
const arbFormula = fc.constantFrom('NOW()', 'B2+1', 'LOOKUP(1,C1:C3)', '1/0');
const arbName = fc.constantFrom('Zed', 'alpha', 'Beta', 'beta', 'Rate', 'PassRate');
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

const arbFailedSheet = fc.record(
  {
    name: fc.constantFrom('Big', 'Sales', 'Rates', 'Pass Rates'),
    reason: fc.constantFrom<'too_large' | 'duplicate_name' | 'out_of_range'>('too_large', 'duplicate_name', 'out_of_range'),
  },
  { noNullPrototype: true },
);

const arbPartialLoad: fc.Arbitrary<PartialLoadMessage | null> = fc.oneof(
  fc.constant<PartialLoadMessage | null>(null),
  fc
    .tuple(
      fc.constantFrom('book.xlsx', 'new.xlsx', 'Q3 plan (v2).XLSX'),
      fc.uniqueArray(arbFailedSheet, { minLength: 1, maxLength: 3, selector: (sheet) => sheet.name }),
    )
    .map(([fileName, sheets]): PartialLoadMessage | null => describePartialLoad(fileName, sheets)),
);

const arbCase = fc.record({
  findings: fc.array(arbFinding, { maxLength: 14 }),
  partialLoad: arbPartialLoad,
}, { noNullPrototype: true });

interface Tally {
  runs: number;
  empty: number;
  withPartial: number;
  withPartialAndFindings: number;
  severalFailedSheets: number;
  cellInTwoKinds: number;
  cellWithSeveralReasons: number;
  kindsSeen: Set<string>;
}

// JSON with the keys of every object sorted, so two rows compare equal whatever their key order.
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stable(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const multiset = (rows: readonly unknown[]): string[] => rows.map(stable).sort();

// The 9.2 sort key of a reason: its rank, then its name without regard to case.
const keyOf = (reason: CannotTestReason): [number, string] => [REASON_ORDER.indexOf(reason.type), nameOf(reason)];
const before = (a: [number, string], b: [number, string]): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

function check(tally: Tally | null, input: { findings: Finding[]; partialLoad: PartialLoadMessage | null }): void {
  // Copies made before the call, so code that changes its input cannot change the expectation.
  const findings = structuredClone(input.findings);
  const partialLoad = structuredClone(input.partialLoad);
  const view = buildFindingsView(input.findings, input.partialLoad);

  // Exact shape. The partial-load entry, when there is one, is the first entry and the only one of
  // its kind.
  expect(Object.keys(view)).toStrictEqual(['entries', 'emptyMessage']);
  const groups = partialLoad === null ? view.entries : view.entries.slice(1);
  if (partialLoad !== null) expect(view.entries[0]).toStrictEqual({ kind: 'partialLoad', message: partialLoad });
  expect(groups.some((entry) => entry.kind === 'partialLoad')).toBe(false);
  expect(view.emptyMessage).toBe(findings.length === 0 ? NO_FINDINGS_MESSAGE : null);
  // The one text the view supplies itself has no pass wording (workbook text may, so it is not searched).
  if (view.emptyMessage !== null) expect(view.emptyMessage).not.toMatch(/\bpass|\bsuccess|\bsucceed|\ball clear\b|\bok\b/i);

  // The groups that have rows, in the fixed order, and in each exactly the rows of its Findings: one
  // per Finding of that kind, with its sheet, address, formula text and message and nothing more,
  // so a cell with Findings of two kinds has a row in each group, and no row has a status.
  const expected = expectedGroups(findings) as { kind: string; rows: unknown[] }[];
  expect(groups.map((entry) => entry.kind)).toStrictEqual(expected.map((group) => group.kind));
  groups.forEach((entry, index) => {
    expect(multiset((entry as { rows: unknown[] }).rows)).toStrictEqual(multiset(expected[index]?.rows ?? []));
  });

  // One row per cannot-test reason, and the reasons of each cell in the order of 9.2.
  const cannot = groups.find((entry) => entry.kind === 'cannotTest');
  if (cannot?.kind === 'cannotTest') {
    const byCell = new Map<string, [number, string][]>();
    for (const row of cannot.rows) {
      const key = `${row.sheet}|${row.address}`;
      byCell.set(key, [...(byCell.get(key) ?? []), keyOf(row.reason)]);
    }
    for (const keys of byCell.values()) {
      for (let i = 1; i < keys.length; i += 1) expect(before(keys[i] as [number, string], keys[i - 1] as [number, string])).toBe(false);
    }
  }

  // The input is unchanged.
  expect(input.findings).toStrictEqual(findings);
  expect(input.partialLoad).toStrictEqual(partialLoad);

  if (tally !== null) {
    tally.runs += 1;
    if (findings.length === 0) tally.empty += 1;
    if (partialLoad !== null) tally.withPartial += 1;
    if (partialLoad !== null && findings.length > 0) tally.withPartialAndFindings += 1;
    if (partialLoad !== null && partialLoad.text.includes(',')) tally.severalFailedSheets += 1;
    for (const f of findings) tally.kindsSeen.add(f.kind);
    // Two kinds: the valid pair, a cannot-test and a lookup warning on one cell (10.6 rules out a
    // cannot-test with an error value). Several reasons: two reasons of one cell given out of the
    // 9.2 order, so the sort is exercised.
    const kindsOfCell = new Map<string, Set<string>>();
    const reasonsOfCell = new Map<string, [number, string][]>();
    for (const f of findings) {
      if (f.kind !== 'cannotTest' && f.kind !== 'lookupWarning') continue;
      const key = `${f.cell.sheet}|${f.cell.address}`;
      kindsOfCell.set(key, new Set([...(kindsOfCell.get(key) ?? []), f.kind]));
      if (f.kind === 'cannotTest') reasonsOfCell.set(key, [...(reasonsOfCell.get(key) ?? []), keyOf(f.reason)]);
    }
    if ([...kindsOfCell.values()].some((s) => s.size === 2)) tally.cellInTwoKinds += 1;
    const outOfOrder = (keys: [number, string][]): boolean => keys.some((key, i) => keys.slice(0, i).some((earlier) => before(key, earlier)));
    if ([...reasonsOfCell.values()].some(outOfOrder)) tally.cellWithSeveralReasons += 1;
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
      withPartialAndFindings: 0,
      severalFailedSheets: 0,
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
    expect(tally.withPartialAndFindings).toBeGreaterThan(0);
    expect(tally.severalFailedSheets).toBeGreaterThan(0);
    expect(tally.cellInTwoKinds).toBeGreaterThan(0);
    expect(tally.cellWithSeveralReasons).toBeGreaterThan(0);
    expect([...tally.kindsSeen].sort()).toStrictEqual([...GROUP_ORDER].sort());
  });
});
