import { describe, expect, it } from 'vitest';
import {
  CANNOT_TEST_RANK,
  cannotTestFinding,
  cannotTestMessage,
  compareReasons,
  circularReferenceFinding,
  circularReferenceMessage,
  errorValueFinding,
  errorValueMessage,
  type ErrorCode,
  externalLinkFinding,
  lookupWarningFinding,
  macrosFinding,
  nameConflictFinding,
  pivotTableFinding,
  type CannotTestReason,
} from './findings';

describe('cannotTestMessage equals its template', () => {
  it('9.7 "This cell has a formula that Coldspot cannot read, so it cannot be tested."', () => {
    expect(cannotTestMessage({ type: 'unparsable' })).toBe(
      'This cell has a formula that Coldspot cannot read, so it cannot be tested.',
    );
  });
  it('9.8 "This cell is part of an array formula, which Coldspot does not test, so it cannot be tested."', () => {
    expect(cannotTestMessage({ type: 'arrayFormula' })).toBe(
      'This cell is part of an array formula, which Coldspot does not test, so it cannot be tested.',
    );
  });
  it('9.2 "This cell uses FUNCTION, which Coldspot cannot calculate, so it cannot be tested."', () => {
    expect(cannotTestMessage({ type: 'unsupportedFunction', functions: ['LOOKUP'] })).toBe(
      'This cell uses LOOKUP, which Coldspot cannot calculate, so it cannot be tested.',
    );
  });
  it('9.6 two functions: "This cell uses LOOKUP and RANK, which Coldspot cannot calculate, so it cannot be tested."', () => {
    expect(
      cannotTestMessage({ type: 'unsupportedFunction', functions: ['LOOKUP', 'RANK'] }),
    ).toBe('This cell uses LOOKUP and RANK, which Coldspot cannot calculate, so it cannot be tested.');
  });
  it('9.6 three functions: "A, B and C"', () => {
    expect(
      cannotTestMessage({ type: 'unsupportedFunction', functions: ['A', 'B', 'C'] }),
    ).toBe('This cell uses A, B and C, which Coldspot cannot calculate, so it cannot be tested.');
  });
  it('9.13 "This cell uses the name NAME, whose definition uses FUNCTION, which Coldspot cannot calculate, so it cannot be tested."', () => {
    expect(
      cannotTestMessage({ type: 'unsupportedViaName', name: 'Rate', functions: ['LOOKUP'] }),
    ).toBe(
      'This cell uses the name Rate, whose definition uses LOOKUP, which Coldspot cannot calculate, so it cannot be tested.',
    );
    expect(
      cannotTestMessage({ type: 'unsupportedViaName', name: 'Rate', functions: ['A', 'B'] }),
    ).toBe(
      'This cell uses the name Rate, whose definition uses A and B, which Coldspot cannot calculate, so it cannot be tested.',
    );
  });
  it('12.4 "This cell refers to the file "Budget.xlsx", which Coldspot does not open, so it cannot be tested."', () => {
    expect(cannotTestMessage({ type: 'externalFile', file: 'Budget.xlsx' })).toBe(
      'This cell refers to the file "Budget.xlsx", which Coldspot does not open, so it cannot be tested.',
    );
  });
  it('12.4 unknown file: the text says "another file"', () => {
    expect(cannotTestMessage({ type: 'externalFile', file: null })).toBe(
      'This cell refers to another file, which Coldspot does not open, so it cannot be tested.',
    );
  });
  it('9.10 "This cell uses the name NAME, which Coldspot cannot load, so it cannot be tested."', () => {
    expect(cannotTestMessage({ type: 'unusableName', name: 'Rate' })).toBe(
      'This cell uses the name Rate, which Coldspot cannot load, so it cannot be tested.',
    );
  });
  it('9.15 "This cell uses the name NAME, whose chain of names is circular, so it cannot be tested."', () => {
    expect(cannotTestMessage({ type: 'circularName', name: 'Rate' })).toBe(
      'This cell uses the name Rate, whose chain of names is circular, so it cannot be tested.',
    );
  });
  it('9.14 "This cell uses the name NAME, whose definition uses the name UNUSABLE, which Coldspot cannot load, so it cannot be tested."', () => {
    expect(
      cannotTestMessage({ type: 'unusableViaName', name: 'Rate', unusable: ['Tax'] }),
    ).toBe(
      'This cell uses the name Rate, whose definition uses the name Tax, which Coldspot cannot load, so it cannot be tested.',
    );
    expect(
      cannotTestMessage({ type: 'unusableViaName', name: 'Rate', unusable: ['Fee', 'Tax'] }),
    ).toBe(
      'This cell uses the name Rate, whose definition uses the name Fee and Tax, which Coldspot cannot load, so it cannot be tested.',
    );
    expect(
      cannotTestMessage({ type: 'unusableViaName', name: 'Rate', unusable: ['A', 'B', 'C'] }),
    ).toBe(
      'This cell uses the name Rate, whose definition uses the name A, B and C, which Coldspot cannot load, so it cannot be tested.',
    );
  });
  it('9.9 volatile, one and several functions', () => {
    expect(cannotTestMessage({ type: 'volatile', functions: ['NOW'] })).toBe(
      'This cell uses NOW, which gives a different result each time, so it cannot be tested.',
    );
    expect(cannotTestMessage({ type: 'volatile', functions: ['NOW', 'RAND'] })).toBe(
      'This cell uses NOW and RAND, which give a different result each time, so it cannot be tested.',
    );
  });
  it('9.11 "This cell uses the name NAME, whose definition uses NOW, which gives a different result each time, so it cannot be tested."', () => {
    expect(
      cannotTestMessage({ type: 'volatileViaName', name: 'Stamp', functions: ['NOW'] }),
    ).toBe(
      'This cell uses the name Stamp, whose definition uses NOW, which gives a different result each time, so it cannot be tested.',
    );
  });
  it('11.18 "Coldspot\'s formula engine can\'t calculate this lookup\'s empty-text match type, so this cell is not tested."', () => {
    expect(cannotTestMessage({ type: 'matchEmptyText' })).toBe(
      "Coldspot's formula engine can't calculate this lookup's empty-text match type, so this cell is not tested.",
    );
  });
  it('9.12 "Coldspot\'s formula engine can\'t calculate this lookup, so this cell is not tested."', () => {
    expect(cannotTestMessage({ type: 'oneCellLookup' })).toBe(
      "Coldspot's formula engine can't calculate this lookup, so this cell is not tested.",
    );
  });
  it('9.3 "This cell depends on Sheet1!B4, which cannot be tested, so it cannot be tested either."', () => {
    expect(
      cannotTestMessage({ type: 'upstream', upstream: { sheet: 'Sheet1', address: 'B4' } }),
    ).toBe('This cell depends on Sheet1!B4, which cannot be tested, so it cannot be tested either.');
  });
  it('cannotTestFinding carries the reason and its message', () => {
    const finding = cannotTestFinding({ sheet: 'S', address: 'A1' }, 'LOOKUP(1,B1:B3)', {
      type: 'unsupportedFunction',
      functions: ['LOOKUP'],
    });
    expect(finding).toEqual({
      kind: 'cannotTest',
      cell: { sheet: 'S', address: 'A1' },
      formula: 'LOOKUP(1,B1:B3)',
      reason: { type: 'unsupportedFunction', functions: ['LOOKUP'] },
      message: 'This cell uses LOOKUP, which Coldspot cannot calculate, so it cannot be tested.',
    });
  });
});

describe('compareReasons', () => {
  const ORDER: CannotTestReason[] = [
    { type: 'unparsable' },
    { type: 'arrayFormula' },
    { type: 'unsupportedFunction', functions: ['X'] },
    { type: 'unsupportedViaName', name: 'a', functions: ['X'] },
    { type: 'externalFile', file: 'a.xlsx' },
    { type: 'unusableName', name: 'a' },
    { type: 'circularName', name: 'a' },
    { type: 'unusableViaName', name: 'a', unusable: ['b'] },
    { type: 'volatile', functions: ['NOW'] },
    { type: 'volatileViaName', name: 'a', functions: ['NOW'] },
    { type: 'matchEmptyText' },
    { type: 'oneCellLookup' },
    { type: 'upstream', upstream: { sheet: 'S', address: 'A1' } },
  ];

  it('9.2 order: the thirteen reasons sort by rank, whatever the input order', () => {
    expect(ORDER).toHaveLength(13);
    const reversed = [...ORDER].reverse().sort(compareReasons);
    expect(reversed.map((r) => r.type)).toEqual(ORDER.map((r) => r.type));
    ORDER.forEach((r, i) => expect(CANNOT_TEST_RANK[r.type]).toBe(i + 1));
  });

  it('9.2 every unusableName mark is listed before every circularName mark', () => {
    const marks: CannotTestReason[] = [
      { type: 'circularName', name: 'a' },
      { type: 'unusableName', name: 'z' },
    ];
    expect(marks.sort(compareReasons).map((r) => r.type)).toEqual(['unusableName', 'circularName']);
  });

  it('9.2 marks of one rank sort A to Z by name, ignoring letter case', () => {
    const marks: CannotTestReason[] = [
      { type: 'unusableName', name: 'beta' },
      { type: 'unusableName', name: 'Alpha' },
      { type: 'unusableName', name: 'CHARLIE' },
      { type: 'unusableName', name: 'alpine' },
    ];
    const names = marks.sort(compareReasons).map((r) => (r.type === 'unusableName' ? r.name : ''));
    expect(names).toEqual(['Alpha', 'alpine', 'beta', 'CHARLIE']);
  });

  it('12.4 file marks sort A to Z by file name ignoring case (Z.xlsx after a.xlsx)', () => {
    const marks: CannotTestReason[] = [
      { type: 'externalFile', file: 'Z.xlsx' },
      { type: 'externalFile', file: 'a.xlsx' },
    ];
    const files = marks.sort(compareReasons).map((r) => (r.type === 'externalFile' ? r.file : ''));
    expect(files).toEqual(['a.xlsx', 'Z.xlsx']);
  });

  it('names that differ only in case compare equal', () => {
    expect(
      compareReasons({ type: 'circularName', name: 'Rate' }, { type: 'circularName', name: 'RATE' }),
    ).toBe(0);
  });
});

describe('lookup warning (11.5)', () => {
  const cell = { sheet: 'S', address: 'A1' };
  it('one function: "The result of this VLOOKUP lookup depends on the order of the data, so a person should check it."', () => {
    const finding = lookupWarningFinding(cell, 'x', ['VLOOKUP']);
    expect(finding.message).toBe(
      'The result of this VLOOKUP lookup depends on the order of the data, so a person should check it.',
    );
  });
  it('several functions: "The results of these MATCH and VLOOKUP lookups depend on the order of the data, so a person should check them."', () => {
    const finding = lookupWarningFinding(cell, 'x', ['VLOOKUP', 'MATCH', 'VLOOKUP']);
    expect(finding.message).toBe(
      'The results of these MATCH and VLOOKUP lookups depend on the order of the data, so a person should check them.',
    );
    expect(finding).toMatchObject({ functions: ['MATCH', 'VLOOKUP'] });
  });
  it('names no spreadsheet program', () => {
    const text = lookupWarningFinding(cell, 'x', ['LOOKUP']).message;
    expect(text).toContain('LOOKUP');
    expect(text).toContain('depends on the order of the data');
    expect(text.toLowerCase()).not.toMatch(/excel|sheets|calc|libreoffice/);
  });
});

describe('out-of-scope texts (12.1 to 12.3)', () => {
  it('"This file has macros. Coldspot does not run macros."', () => {
    expect(macrosFinding().message).toBe('This file has macros. Coldspot does not run macros.');
  });
  it('"Sheet "Sales" has a pivot table. Coldspot does not test pivot tables."', () => {
    const finding = pivotTableFinding('Sales');
    expect(finding.message).toBe('Sheet "Sales" has a pivot table. Coldspot does not test pivot tables.');
    expect(finding).toMatchObject({ feature: 'pivotTable', sheet: 'Sales' });
  });
  it('a pivot table on a sheet that cannot be resolved omits the sheet and quotes no name (13.3)', () => {
    const finding = pivotTableFinding();
    expect(finding).toEqual({
      kind: 'outOfScope',
      feature: 'pivotTable',
      message: 'A sheet in this file has a pivot table. Coldspot does not test pivot tables.',
    });
    expect('sheet' in finding).toBe(false);
    expect(finding.message).not.toContain('"');
  });
  it('a sheet really named "a sheet" is still quoted as a name', () => {
    const finding = pivotTableFinding('a sheet');
    expect(finding.message).toBe('Sheet "a sheet" has a pivot table. Coldspot does not test pivot tables.');
    expect(finding).toMatchObject({ sheet: 'a sheet' });
  });
  it('"This file links to other files. Coldspot does not follow links to other files."', () => {
    expect(externalLinkFinding().message).toBe(
      'This file links to other files. Coldspot does not follow links to other files.',
    );
  });
});

describe('name conflict (6.3)', () => {
  // The spec gives no template. Requirement glossary: the finding states that the workbook
  // defines the name and that Coldspot uses its own boolean meaning instead.
  it('states the name, and that Coldspot uses its own boolean meaning', () => {
    const finding = nameConflictFinding('TRUE', null);
    expect(finding).toMatchObject({ kind: 'nameConflict', name: 'TRUE', scope: null });
    expect(finding.message).toBe(
      'This file defines the name TRUE. Coldspot uses its own boolean meaning of TRUE instead.',
    );
  });
  it('names the sheet for a sheet-scoped definition', () => {
    expect(nameConflictFinding('FALSE', 'Data').message).toBe(
      'This file defines the name FALSE on sheet "Data". Coldspot uses its own boolean meaning of FALSE instead.',
    );
  });
});

const ERROR_TEXTS: [ErrorCode, string][] = [
  [
    '#NULL!',
    'This cell shows #NULL!, which means this cell or a cell it depends on has a null error, such as asking for the cells that two ranges have in common when they have none.',
  ],
  [
    '#DIV/0!',
    'This cell shows #DIV/0!, which means this cell or a cell it depends on has a division by zero error.',
  ],
  [
    '#VALUE!',
    'This cell shows #VALUE!, which means this cell or a cell it depends on has a value error, such as text where a number is needed.',
  ],
  [
    '#REF!',
    'This cell shows #REF!, which means this cell or a cell it depends on has a reference error, such as a reference to a cell that does not exist.',
  ],
  [
    '#NAME?',
    'This cell shows #NAME?, which means this cell or a cell it depends on has a name error, such as a name that is not defined.',
  ],
  [
    '#NUM!',
    'This cell shows #NUM!, which means this cell or a cell it depends on has a number error, such as a number that a calculation cannot accept or a calculation that does not reach a result.',
  ],
  [
    '#N/A',
    'This cell shows #N/A, which means a value is not available in this cell or in a cell it depends on, for example because a search found nothing.',
  ],
  [
    '#SPILL!',
    'This cell shows #SPILL!, which means this cell or a cell it depends on has a spill error, such as a result that does not fit in the cells around it.',
  ],
  [
    '#ERROR!',
    'This cell shows #ERROR!, which means this cell or a cell it depends on could not be calculated.',
  ],
  [
    '#CYCLE!',
    'This cell shows #CYCLE!, which means this cell or a cell it depends on has a cycle error, such as a formula that uses its own result, directly or through other cells.',
  ],
];

describe('errorValueMessage (10.7)', () => {
  it.each(ERROR_TEXTS)('the message of %s equals its template', (code, text) => {
    expect(errorValueMessage(code)).toBe(text);
  });

  it('the table covers every code once and the Finding has the exact shape', () => {
    expect(new Set(ERROR_TEXTS.map(([code]) => code)).size).toBe(10);
    expect(errorValueFinding({ sheet: 'S', address: 'B2' }, '1/0', '#DIV/0!')).toEqual({
      kind: 'errorValue',
      cell: { sheet: 'S', address: 'B2' },
      formula: '1/0',
      code: '#DIV/0!',
      message:
        'This cell shows #DIV/0!, which means this cell or a cell it depends on has a division by zero error.',
    });
  });

  it('the fixed words name no spreadsheet program and hold no dash', () => {
    for (const [code] of ERROR_TEXTS) {
      const message = errorValueMessage(code);
      expect(message).not.toMatch(/excel|sheets|libreoffice|google/i);
      expect(message).not.toMatch(/[\u2013\u2014]/);
    }
  });
});

describe('circularReferenceMessage (10.8)', () => {
  const ref = (sheet: string, address: string): { sheet: string; address: string } => ({
    sheet,
    address,
  });
  const TAIL =
    'Change their formulas until none of these cells uses its own result, directly or through the others.';

  it('one cell', () => {
    expect(circularReferenceMessage([ref('Sheet1', 'B4')])).toBe(
      'Sheet1!B4 refers to itself. Change its formula so that it no longer uses its own result.',
    );
  });
  it('two cells', () => {
    expect(circularReferenceMessage([ref('Sheet1', 'B4'), ref('Sheet1', 'C4')])).toBe(
      `These cells refer to each other in a circle: Sheet1!B4 and Sheet1!C4. ${TAIL}`,
    );
  });
  it('three cells', () => {
    expect(
      circularReferenceMessage([ref('Sheet1', 'B4'), ref('Sheet1', 'C4'), ref('Sheet1', 'D4')]),
    ).toBe(
      `These cells refer to each other in a circle: Sheet1!B4, Sheet1!C4 and Sheet1!D4. ${TAIL}`,
    );
  });
  it('a sheet name with a space and an apostrophe is written as the workbook has it', () => {
    expect(circularReferenceMessage([ref("Ops' Q1", 'A1'), ref('My Sheet', 'B2')])).toBe(
      `These cells refer to each other in a circle: Ops' Q1!A1 and My Sheet!B2. ${TAIL}`,
    );
  });
  it('workbook-supplied names appear verbatim: a sheet named Excel gives Excel!A1', () => {
    expect(circularReferenceMessage([ref('Excel', 'A1')])).toBe(
      'Excel!A1 refers to itself. Change its formula so that it no longer uses its own result.',
    );
  });
  it('the fixed words name no spreadsheet program and hold no dash', () => {
    const one = circularReferenceMessage([ref('X', 'A1')]).replace('X!A1', '');
    const many = circularReferenceMessage([ref('X', 'A1'), ref('X', 'A2')]).replace(/X!A\d/g, '');
    for (const text of [one, many]) {
      expect(text).not.toMatch(/excel|sheets|libreoffice|google/i);
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
  });
  it('the Finding carries cells and formulas in the order given', () => {
    const cells = [
      { cell: ref("Ops' Q1", 'B4'), formula: 'Z4' },
      { cell: ref("Ops' Q1", 'Z4'), formula: 'AA4' },
      { cell: ref("Ops' Q1", 'AA4'), formula: 'B10' },
      { cell: ref("Ops' Q1", 'B10'), formula: '2026!A1' },
      { cell: ref('2026', 'A1'), formula: 'B4' },
    ];
    expect(circularReferenceFinding(cells)).toEqual({
      kind: 'circularReference',
      cells,
      message: `These cells refer to each other in a circle: Ops' Q1!B4, Ops' Q1!Z4, Ops' Q1!AA4, Ops' Q1!B10 and 2026!A1. ${TAIL}`,
    });
  });
});
