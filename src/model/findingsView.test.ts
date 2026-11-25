import { describe, expect, it } from 'vitest';
import {
  cannotTestFinding,
  circularReferenceFinding,
  errorValueFinding,
  externalLinkFinding,
  lookupWarningFinding,
  macrosFinding,
  nameConflictFinding,
  pivotTableFinding,
  type CellRef,
  type Finding,
} from './findings';
import { buildFindingsView, NO_FINDINGS_MESSAGE, type FindingsGroup, type FindingsView } from './findingsView';
import { describePartialLoad } from './summary';

// The view's entries are one ordered list since PR #35 review round 1; the groups are the entries
// after the partial-load entry.
function groupsOf(view: FindingsView): FindingsGroup[] {
  return view.entries.filter((entry): entry is FindingsGroup => entry.kind !== 'partialLoad');
}

const A1: CellRef = { sheet: 'Data', address: 'A1' };
const B2: CellRef = { sheet: 'Data', address: 'B2' };

const partial = describePartialLoad('book.xlsx', [{ name: 'Big', reason: 'too_large' }]);

describe('buildFindingsView', () => {
  it('gives the fixed empty text and no groups for an empty list', () => {
    expect(buildFindingsView([], null)).toEqual({
      entries: [],
      emptyMessage: 'No Findings were found. This does not mean any rule has been tested.',
    });
    expect(NO_FINDINGS_MESSAGE).toBe(
      'No Findings were found. This does not mean any rule has been tested.',
    );
  });

  it('gives one group with exact rows', () => {
    const finding = errorValueFinding(A1, 'B1/0', '#DIV/0!');
    expect(buildFindingsView([finding], null)).toEqual({
      entries: [
        {
          kind: 'errorValue',
          rows: [{ sheet: 'Data', address: 'A1', formula: 'B1/0', message: finding.message }],
        },
      ],
      emptyMessage: null,
    });
  });

  it('lists every group in the fixed order whatever the input order', () => {
    const findings: Finding[] = [
      macrosFinding(),
      nameConflictFinding('TRUE', null),
      circularReferenceFinding([
        { cell: A1, formula: 'B2' },
        { cell: B2, formula: 'A1' },
      ]),
      errorValueFinding(A1, '1/0', '#DIV/0!'),
      lookupWarningFinding(A1, 'LOOKUP(1,C1:C3)', ['LOOKUP']),
      cannotTestFinding(A1, 'NOW()', { type: 'volatile', functions: ['NOW'] }),
    ];
    const view = buildFindingsView(findings, null);
    expect(groupsOf(view).map((g) => g.kind)).toEqual([
      'cannotTest',
      'lookupWarning',
      'errorValue',
      'circularReference',
      'nameConflict',
      'outOfScope',
    ]);
    const circular = groupsOf(view)[3];
    expect(circular).toEqual({
      kind: 'circularReference',
      rows: [
        {
          cells: [
            { sheet: 'Data', address: 'A1', formula: 'B2' },
            { sheet: 'Data', address: 'B2', formula: 'A1' },
          ],
          message: findings[2]?.message,
        },
      ],
    });
    expect(groupsOf(view)[4]).toEqual({
      kind: 'nameConflict',
      rows: [{ name: 'TRUE', scope: null, message: findings[1]?.message }],
    });
    expect(groupsOf(view)[5]).toEqual({
      kind: 'outOfScope',
      rows: [{ feature: 'macros', message: findings[0]?.message }],
    });
    expect(view.emptyMessage).toBeNull();
  });

  it('keeps the sheet on a pivot table row and leaves it off when unknown', () => {
    const view = buildFindingsView([pivotTableFinding('Sales'), pivotTableFinding(), externalLinkFinding()], null);
    expect(groupsOf(view)).toEqual([
      {
        kind: 'outOfScope',
        rows: [
          { feature: 'pivotTable', sheet: 'Sales', message: pivotTableFinding('Sales').message },
          { feature: 'pivotTable', message: pivotTableFinding().message },
          { feature: 'externalLink', message: externalLinkFinding().message },
        ],
      },
    ]);
  });

  it('lists a LOOKUP cell under both cannot test and lookup warning', () => {
    const cannot = cannotTestFinding(A1, 'LOOKUP(1,C1:C3)', {
      type: 'unsupportedFunction',
      functions: ['LOOKUP'],
    });
    const warn = lookupWarningFinding(A1, 'LOOKUP(1,C1:C3)', ['LOOKUP']);
    const view = buildFindingsView([warn, cannot], null);
    expect(groupsOf(view)).toEqual([
      {
        kind: 'cannotTest',
        rows: [
          {
            sheet: 'Data',
            address: 'A1',
            formula: 'LOOKUP(1,C1:C3)',
            message: cannot.message,
            reason: { type: 'unsupportedFunction', functions: ['LOOKUP'] },
          },
        ],
      },
      {
        kind: 'lookupWarning',
        rows: [{ sheet: 'Data', address: 'A1', formula: 'LOOKUP(1,C1:C3)', message: warn.message }],
      },
    ]);
  });

  it('lists a LOOKUP cell under both groups whichever Finding comes first', () => {
    const cannot = cannotTestFinding(A1, 'LOOKUP(1,C1:C3)', {
      type: 'unsupportedFunction',
      functions: ['LOOKUP'],
    });
    const warn = lookupWarningFinding(A1, 'LOOKUP(1,C1:C3)', ['LOOKUP']);
    const view = buildFindingsView([cannot, warn], null);
    expect(groupsOf(view).map((g) => [g.kind, g.rows.length])).toEqual([
      ['cannotTest', 1],
      ['lookupWarning', 1],
    ]);
  });

  it('gives one row per cannot-test reason in the order of 9.2, cells in first-seen order', () => {
    const f = 'NOW()+RANK(1,A1:A3)';
    const upstream = cannotTestFinding(A1, f, { type: 'upstream', upstream: B2 });
    const volatile = cannotTestFinding(A1, f, { type: 'volatile', functions: ['NOW'] });
    const unsupported = cannotTestFinding(A1, f, { type: 'unsupportedFunction', functions: ['RANK'] });
    const other = cannotTestFinding(B2, 'X', { type: 'unparsable' });
    const view = buildFindingsView([upstream, other, volatile, unsupported], null);
    const group = groupsOf(view)[0];
    if (group?.kind !== 'cannotTest') throw new Error('expected the cannot test group');
    expect(group.rows.map((r) => [r.address, r.reason.type])).toEqual([
      ['A1', 'unsupportedFunction'],
      ['A1', 'volatile'],
      ['A1', 'upstream'],
      ['B2', 'unparsable'],
    ]);
    expect(group.rows.map((r) => r.message)).toEqual([
      unsupported.message,
      volatile.message,
      upstream.message,
      other.message,
    ]);
  });

  it('sorts two marks of one reason A to Z by name without regard to case', () => {
    const f = 'x';
    const zed = cannotTestFinding(A1, f, { type: 'unusableName', name: 'Zed' });
    const alpha = cannotTestFinding(A1, f, { type: 'unusableName', name: 'alpha' });
    const view = buildFindingsView([zed, alpha], null);
    expect(groupsOf(view)[0]?.rows.map((r) => r.message)).toEqual([alpha.message, zed.message]);
  });

  it('does not change its input', () => {
    const findings: Finding[] = [
      cannotTestFinding(A1, 'f', { type: 'upstream', upstream: B2 }),
      cannotTestFinding(A1, 'f', { type: 'unparsable' }),
    ];
    const copy = structuredClone(findings);
    buildFindingsView(findings, partial);
    expect(findings).toEqual(copy);
  });

  it('puts the partial-load entry first with the file name and no Findings', () => {
    const view = buildFindingsView([], partial);
    expect(view).toEqual({
      entries: [{ kind: 'partialLoad', message: partial }],
      emptyMessage: NO_FINDINGS_MESSAGE,
    });
    expect(view.entries[0]?.kind === 'partialLoad' && view.entries[0].message.fileName).toBe('book.xlsx');
  });

  it('keeps the partial-load entry beside Findings from a kept workbook', () => {
    const finding = errorValueFinding(A1, '1/0', '#DIV/0!');
    const view = buildFindingsView([finding], partial);
    expect(view.entries.map((entry) => entry.kind)).toEqual(['partialLoad', 'errorValue']);
    expect(view.entries[0]).toEqual({ kind: 'partialLoad', message: partial });
    expect(view.emptyMessage).toBeNull();
  });

  it('has no pass wording in any text', () => {
    const view = buildFindingsView([], partial);
    const text = JSON.stringify(view).toLowerCase();
    expect(text).not.toMatch(/\bpass(ed|es)?\b|\bsuccess|\ball clear\b|\bok\b/);
    expect(Object.keys(view)).not.toContain('status');
  });
});
