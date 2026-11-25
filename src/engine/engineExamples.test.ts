import { describe, expect, it } from 'vitest';
import type { CannotTestReason } from '../model/findings';
import type { CellResult } from '../model/results';
import type { CellModel, DefinedNameModel, SheetModel, WorkbookModel } from '../model/workbook';
import { buildEngineConfig } from './config';
import { FormulaEngine } from './FormulaEngine';
import { findFunctionCalls } from './formula/calls';
import type { ArgSlot } from './formula/calls';
import { tokenizeFormula } from './formula/tokenize';
import { buildEngineForTests, registeredFunctionNames } from './hyperformulaAdapter';
import type { EngineAddress, EngineContent, EngineResult, EngineValue } from './hyperformulaAdapter';
import { loadWorkbook } from './loadWorkbook';

// Recorded engine examples (task 17.17). They pin what HyperFormula 3.5.0 did when the design
// recorded it (Decision 3, Decision 5, the Verification log), so that an upgrade that changes it
// fails here. Every engine read goes through the adapter. A failing example means the library or
// the design changed: report it, do not edit the expectation.
//
// Limits: each example is one small workbook. Nothing here compares a result with Excel or
// LibreOffice, and nothing says how those programs behave.

const CONFIG = buildEngineConfig(false);

function at(row: number, col: number, sheet = 0): EngineAddress {
  return { sheet, row, col };
}

const NA = { errorType: 'NA' };
const VALUE = { errorType: 'VALUE' };
const NAME = { errorType: 'NAME' };
const CYCLE = { errorType: 'CYCLE' };
const REF = { errorType: 'REF' };
const PARSE = { errorType: 'ERROR' };

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function text(address: string, value: string): CellModel {
  return { address, kind: 'constant', value: { type: 'text', value } };
}
function formula(address: string, source: string): CellModel {
  return { address, kind: 'formula', formula: source };
}
function sheetOf(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
function workbook(sheets: SheetModel[], names: DefinedNameModel[] = [], date1904 = false): WorkbookModel {
  return { fileName: 'x.xlsx', date1904, sheets, names, externalLinks: [] };
}
function name(nameText: string, reference: string, scope: string | null = null): DefinedNameModel {
  return { name: nameText, scope, reference };
}

describe('Decision 3: the parity table for omitted, empty and empty-cell arguments', () => {
  // A1:A5 = 10 to 50, B1:B5 = a to e, D1 empty (design, Decision 3).
  const rows: EngineContent[][] = [10, 20, 30, 40, 50].map((n, i) => [n, 'abcde'.charAt(i)]);
  const engine = buildEngineForTests({ S: rows }, CONFIG, []);
  const read = (source: string): EngineResult => engine.calculateFormula(source, 0);

  const table: [string, EngineResult][] = [
    ['=MATCH(25,A1:A5)', 2],
    ['=MATCH(25,A1:A5,)', NA],
    ['=MATCH(25,A1:A5,D1)', NA],
    ['=VLOOKUP(25,A1:B5,2)', 'b'],
    ['=VLOOKUP(25,A1:B5,2,)', NA],
    ['=VLOOKUP(25,A1:B5,2,D1)', NA],
    ['=XLOOKUP(25,A1:A5,B1:B5,"nf",-1)', 'b'],
    ['=XLOOKUP(25,A1:A5,B1:B5,"nf",-1,)', VALUE],
    ['=XLOOKUP(25,A1:A5,B1:B5,"nf",,)', VALUE],
    // An empty-cell reference in each XLOOKUP slot (observed 2026-11-25, PR #30 review round 1,
    // nit 1): the match mode reads as 0 (exact, so not found), the search mode gives #VALUE! like
    // an empty slot, and the if_not_found cell gives an empty result.
    ['=XLOOKUP(25,A1:A5,B1:B5,"nf",D1)', 'nf'],
    ['=XLOOKUP(25,A1:A5,B1:B5,"nf",-1,D1)', VALUE],
    ['=XLOOKUP(25,A1:A5,B1:B5,D1)', null],
  ];

  it('observed: each row of the table gives the recorded result', () => {
    expect(table.map(([source]) => read(source))).toEqual(table.map(([, expected]) => expected));
  });

  it('observed: the tokenizer reads the same formulas as omitted, empty or present slots', () => {
    const slots = (source: string): ArgSlot[] => {
      const [call] = findFunctionCalls(tokenizeFormula(source.slice(1)));
      return call === undefined ? [] : call.args;
    };
    const empty: ArgSlot = { kind: 'empty' };
    const expr = (textOf: string): ArgSlot => ({ kind: 'expression', text: textOf });
    expect(slots('=MATCH(25,A1:A5)')).toEqual([expr('25'), expr('A1:A5')]);
    expect(slots('=MATCH(25,A1:A5,)')).toEqual([expr('25'), expr('A1:A5'), empty]);
    expect(slots('=MATCH(25,A1:A5,D1)')).toEqual([expr('25'), expr('A1:A5'), expr('D1')]);
    expect(slots('=VLOOKUP(25,A1:B5,2)')).toEqual([expr('25'), expr('A1:B5'), expr('2')]);
    expect(slots('=VLOOKUP(25,A1:B5,2,)')).toEqual([expr('25'), expr('A1:B5'), expr('2'), empty]);
    expect(slots('=XLOOKUP(25,A1:A5,B1:B5,"nf",-1,)')).toEqual([
      expr('25'),
      expr('A1:A5'),
      expr('B1:B5'),
      expr('"nf"'),
      expr('-1'),
      empty,
    ]);
    expect(slots('=XLOOKUP(25,A1:A5,B1:B5,"nf",,)')).toEqual([
      expr('25'),
      expr('A1:A5'),
      expr('B1:B5'),
      expr('"nf"'),
      empty,
      empty,
    ]);
  });
});

describe('LOOKUP is unsupported', () => {
  const lookupModel = workbook([
    sheetOf('S', [
      num('A1', 1),
      num('A2', 2),
      num('A3', 3),
      formula('B1', 'LOOKUP(2,A1:A3)'),
      formula('B2', 'IFERROR(LOOKUP(2,A1:A3),0)'),
    ]),
  ]);

  it('observed: LOOKUP is not a registered function, and XMATCH is not either', () => {
    const names = registeredFunctionNames();
    expect(names).toContain('VLOOKUP');
    expect(names).toContain('XLOOKUP');
    expect(names).toContain('MATCH');
    expect(names).not.toContain('LOOKUP');
    expect(names).not.toContain('XMATCH');
  });

  it('observed: the engine gives #NAME? for LOOKUP, and a number for IFERROR(LOOKUP(...),0)', () => {
    const engine = buildEngineForTests({ S: [[1], [2], [3]] }, CONFIG, []);
    expect(engine.calculateFormula('=LOOKUP(2,A1:A3)', 0)).toEqual(NAME);
    // The engine hides the unsupported call behind the fallback value.
    expect(engine.calculateFormula('=IFERROR(LOOKUP(2,A1:A3),0)', 0)).toBe(0);
  });

  it('observed: both cells are marked as unsupported LOOKUP, and a run returns cannotTest for each', () => {
    const facade = new FormulaEngine();
    const outcome = facade.load(lookupModel);
    expect(outcome.status).toBe('loaded');
    if (outcome.status !== 'loaded') return;
    const marks = outcome.findings.filter((finding) => finding.kind === 'cannotTest');
    expect(marks.map((finding) => finding.cell.address)).toEqual(['B1', 'B2']);
    for (const finding of marks) {
      expect(finding.reason).toEqual({ type: 'unsupportedFunction', functions: ['LOOKUP'] });
      expect(finding.message).toBe(
        'This cell uses LOOKUP, which Coldspot cannot calculate, so it cannot be tested.',
      );
    }
    expect(outcome.findings.some((finding) => finding.kind === 'errorValue')).toBe(false);
    const reasons: CannotTestReason[] = [{ type: 'unsupportedFunction', functions: ['LOOKUP'] }];
    const expected: CellResult = { kind: 'cannotTest', reasons: [reasons[0] as CannotTestReason] };
    const run = facade.run({
      inputs: [],
      outputs: [
        { sheet: 'S', address: 'B1' },
        { sheet: 'S', address: 'B2' },
      ],
    });
    expect(run.results).toEqual([expected, expected]);
  });
});

describe('apostrophe-prefixed text', () => {
  it('observed: a leading apostrophe makes text, and the apostrophe is not part of the value', () => {
    const contents: EngineContent[] = ["'abc", "'123", "'=1+1", "'TRUE", "'#N/A", "'", "''x"];
    const engine = buildEngineForTests({ S: [contents] }, CONFIG, []);
    expect(contents.map((_c, col) => engine.cellValue(at(0, col)))).toEqual([
      'abc',
      '123',
      '=1+1',
      'TRUE',
      '#N/A',
      '',
      "'x",
    ]);
    expect(contents.map((_c, col) => engine.cellSerialized(at(0, col)))).toEqual(contents);
  });

  it('observed: the same text without an apostrophe is a number, a boolean string or an error', () => {
    const contents: EngineContent[] = ['123', '#N/A'];
    const engine = buildEngineForTests({ S: [contents] }, CONFIG, []);
    expect(engine.cellValue(at(0, 0))).toBe(123);
    expect(engine.cellValue(at(0, 1))).toEqual(NA);
  });
});

describe('one-cell lookups, written as formulas in cells of a loaded workbook', () => {
  // Sheet1 data A1:C3 = [[1,2,3],[0,0,0],[0,0,0]], sheet Data = [[1,2,3]], names for one cell and a
  // chain of two names (design, Decision 5 and the Verification log).
  const cases: [string, EngineValue][] = [
    ['VLOOKUP(1,A1:A1,1,0)', VALUE],
    ['VLOOKUP(1,A1:A1,1,1)', VALUE],
    ['HLOOKUP(1,A1:A1,1,0)', VALUE],
    ['HLOOKUP(1,A1:A1,1,1)', VALUE],
    ['VLOOKUP(1,$A$1:$A$1,1,0)', VALUE],
    ['VLOOKUP(1,Data!A1:A1,1,0)', VALUE],
    ['VLOOKUP(1,OneCell,1,0)', VALUE],
    ['VLOOKUP(1,ChainA,1,0)', VALUE],
    ['VLOOKUP(1,ChainB,1,0)', VALUE],
    ['HLOOKUP(1,ChainA,1,0)', VALUE],
    ['VLOOKUP(1,INDEX(A1:C3,1,1),1,0)', VALUE],
    ['VLOOKUP(1,OFFSET(A1,0,0,1,1),1,0)', VALUE],
    ['MATCH(1,A1:A1,0)', 1],
    ['MATCH(1,A1:A1,1)', 1],
    ['MATCH(1,A1:A1,-1)', 1],
    ['MATCH(1,A1,0)', 1],
    ['MATCH(1,A1,1)', 1],
    ['MATCH(5,A1:A1,0)', NA],
    ['XLOOKUP(1,A1:A1,A1:A1)', 1],
    ['XLOOKUP(1,A1,A1)', 1],
    ['XLOOKUP(1,A1:A1,A1:A1,"none",1)', 1],
    ['XLOOKUP(1,A1:A1,A1:A1,"none",-1)', 1],
    ['XLOOKUP(1,A1:A1,A1:A1,"none",0,2)', 1],
    ['XLOOKUP(1,A1:A1,A1:A1,"none",0,-2)', 1],
    ['XLOOKUP(5,A1:A1,A1:A1,"none")', 'none'],
    ['VLOOKUP(1,A1:B1,2,0)', 2],
    ['VLOOKUP(1,A1:A3,1,0)', 1],
    ['HLOOKUP(1,A1:C1,1,0)', 1],
    ['HLOOKUP(1,A1:A3,1,0)', 1],
    ['MATCH(1,A1:A3,0)', 1],
    ['XLOOKUP(1,A1:A3,A1:A3)', 1],
    ['VLOOKUP(1,OFFSET(A1,0,0,3,1),1,0)', 1],
  ];
  const model = workbook(
    [
      sheetOf('Sheet1', [
        num('A1', 1),
        num('B1', 2),
        num('C1', 3),
        ...cases.map(([source], index) => formula(`E${index + 1}`, source)),
      ]),
      sheetOf('Data', [num('A1', 1), num('B1', 2), num('C1', 3)]),
    ],
    [
      name('OneCell', 'Sheet1!$A$1:$A$1'),
      name('ChainB', 'Sheet1!$A$1'),
      name('ChainA', 'ChainB'),
    ],
  );

  it('observed: VLOOKUP and HLOOKUP over one cell give #VALUE!, MATCH and XLOOKUP do not, controls give values', () => {
    const loaded = loadWorkbook(model);
    const sheet = loaded.engine.sheetId('Sheet1');
    expect(sheet).toBeDefined();
    if (sheet === undefined) return;
    expect(loaded.names.map((n) => n.usable)).toEqual([true, true, true]);
    const read = cases.map((_c, index) => loaded.engine.cellValue(at(index, 4, sheet)));
    expect(read).toEqual(cases.map(([, expected]) => expected));
    loaded.engine.destroy();
  });

  it('observed: the analysis marks exactly the VLOOKUP and HLOOKUP over one cell, with the oneCellLookup reason', () => {
    const facade = new FormulaEngine();
    const outcome = facade.load(model);
    expect(outcome.status).toBe('loaded');
    if (outcome.status !== 'loaded') return;
    const marked = outcome.findings
      .filter((finding) => finding.kind === 'cannotTest')
      .map((finding) => `${finding.cell.address}:${finding.reason.type}`);
    // The forms the design marks (9.12): the first twelve cases, and the last control, whose table
    // holds an OFFSET call (marked even when the table has several cells).
    const expected = cases
      .map(([source], index) => ({ source, row: index + 1 }))
      .filter(({ source }) => /^[VH]LOOKUP\(1,(A1:A1|\$A\$1:\$A\$1|Data!A1:A1|OneCell|ChainA|ChainB|INDEX|OFFSET)/.test(source))
      .map(({ row }) => `E${row}:oneCellLookup`);
    expect(marked).toEqual(expected);
    expect(expected.length).toBe(13);
  });
});

describe('defined names (Verification log, defined-name checks)', () => {
  // A formula at D1 of sheet S1 and of sheet S2. S1 A1:B1 = 1, 2.
  function evaluate(source: string, names: DefinedNameModel[]): { values: EngineValue[]; usable: boolean[] } {
    const loaded = loadWorkbook(
      workbook(
        [
          sheetOf('S1', [num('A1', 1), num('B1', 2), formula('D1', source), formula('D2', 'UnrelatedOne')]),
          sheetOf('S2', [formula('D1', source)]),
        ],
        [...names, name('UnrelatedOne', '1')],
      ),
    );
    const s1 = loaded.engine.sheetId('S1') ?? -1;
    const s2 = loaded.engine.sheetId('S2') ?? -1;
    const values = [loaded.engine.cellValue(at(0, 3, s1)), loaded.engine.cellValue(at(0, 3, s2)), loaded.engine.cellValue(at(1, 3, s1))];
    const usable = loaded.names.map((n) => n.usable);
    loaded.engine.destroy();
    return { values, usable };
  }
  const isNumber = (value: EngineValue): boolean => typeof value === 'number';

  it('observed: a name defined as NOW() gives a number, and its cell has the name node as a precedent', () => {
    const loaded = loadWorkbook(workbook([sheetOf('S1', [formula('A1', 'Stamp')])], [name('Stamp', 'NOW()')]));
    expect(isNumber(loaded.engine.cellValue(at(0, 0)))).toBe(true);
    expect(loaded.engine.precedents({ kind: 'cell', ...at(0, 0) })).toEqual([
      { kind: 'cell', sheet: -1, row: expect.any(Number) as number, col: expect.any(Number) as number },
    ]);
    loaded.engine.destroy();
  });

  it('observed: a chain Outer = Inner*2, Inner = NOW() gives a number with the names listed in either order', () => {
    const outer = name('Outer', 'Inner*2');
    const inner = name('Inner', 'NOW()');
    for (const names of [[outer, inner], [inner, outer]]) {
      expect(evaluate('Outer', names).values.slice(0, 2).every(isNumber)).toBe(true);
    }
  });

  it('observed: names that use each other, a name that uses itself and a name leading into a cycle give #CYCLE!, and an unrelated name gives 1', () => {
    const mutual = evaluate('X', [name('X', 'Y+1'), name('Y', 'X+1')]);
    expect(mutual.values).toEqual([CYCLE, CYCLE, 1]);
    expect(evaluate('Z', [name('Z', 'Z+1')]).values).toEqual([CYCLE, CYCLE, 1]);
    const leading = evaluate('N', [name('N', 'A+1'), name('A', 'B+1'), name('B', 'A+1')]);
    expect(leading.values).toEqual([CYCLE, CYCLE, 1]);
  });

  it('observed: a diamond that ends at NOW() gives a number', () => {
    const diamond = evaluate('Top', [
      name('Top', 'L+R'),
      name('L', 'C+1'),
      name('R', 'C+2'),
      name('C', 'NOW()'),
    ]);
    expect(diamond.values.slice(0, 2).every(isNumber)).toBe(true);
  });

  it('observed: a global name and a name scoped to S1 give the scoped value on S1 and the global value on S2', () => {
    const result = evaluate('Rate', [name('Rate', '0.1'), name('Rate', '0.2', 'S1')]);
    expect(result.values.slice(0, 2)).toEqual([0.2, 0.1]);
  });

  it('observed: a name scoped to S1, used on S2, gives #NAME?', () => {
    expect(evaluate('Only', [name('Only', '5', 'S1')]).values.slice(0, 2)).toEqual([5, NAME]);
  });

  it('observed: names compare without regard to letter case', () => {
    expect(evaluate('RATE', [name('rate', '0.1')]).values.slice(0, 2)).toEqual([0.1, 0.1]);
  });

  it('observed: a name for a cell gives its value, a name defined as LOOKUP(...) gives #NAME?, a name that uses an undefined name gives #NAME?', () => {
    expect(evaluate('Cell', [name('Cell', 'S1!$A$1')]).values[0]).toBe(1);
    const lookup = evaluate('Broken', [name('Broken', 'LOOKUP(1,S1!$A$1:$B$1)')]);
    expect(lookup.values.slice(0, 2)).toEqual([NAME, NAME]);
    expect(lookup.usable).toEqual([true, true]);
    expect(evaluate('User', [name('User', 'Undefined+1')]).values.slice(0, 2)).toEqual([NAME, NAME]);
  });

  it('observed: a workbook-scope definition does not see a sheet-scoped name', () => {
    const scopedOnly = evaluate('Outer', [name('Outer', 'Loc+1'), name('Loc', '5', 'S1')]);
    expect(scopedOnly.values.slice(0, 2)).toEqual([NAME, NAME]);
    const both = evaluate('Outer', [name('Outer', 'Loc+1'), name('Loc', '100'), name('Loc', '5', 'S1')]);
    expect(both.values.slice(0, 2)).toEqual([101, 101]);
  });

  it('observed: names that do not parse are accepted by the engine, read back as errors, and are not loaded', () => {
    const open = evaluate('Q', [name('Q', '1+')]);
    expect(open.values.slice(0, 2)).toEqual([PARSE, PARSE]);
    expect(open.usable).toEqual([false, true]);
    const colon = evaluate('Q', [name('Q', 'S1!A1:')]);
    expect(colon.usable).toEqual([false, true]);
  });

  it('observed: a definition that refers to a missing sheet is loaded, and its value is #REF!', () => {
    const missing = evaluate('Missing', [name('Missing', 'Nope!$A$1')]);
    expect(missing.values.slice(0, 2)).toEqual([REF, REF]);
    expect(missing.usable).toEqual([true, true]);
  });

  it('observed: a relative reference, an invalid name and a repeated name are refused', () => {
    expect(evaluate('Rel', [name('Rel', 'S1!A1')]).usable).toEqual([false, true]);
    expect(evaluate('1abc', [name('1abc', '5')]).usable).toEqual([false, true]);
    expect(evaluate('q', [name('Q', '1'), name('q', '2')]).usable).toEqual([true, false, true]);
  });
});

describe('date serials', () => {
  function serial(date1904: boolean, source: string): EngineResult {
    const engine = buildEngineForTests({ S: [[null]] }, buildEngineConfig(date1904), []);
    return engine.calculateFormula(source, 0);
  }

  it('observed: the 1900 date system gives 2 for 1900-01-01 (null date 1899-12-30) and 43831 for 2020-01-01', () => {
    // My first expectation, 1, was an untested guess. The design records no value for 1900-01-01.
    expect(serial(false, '=DATE(1900,1,1)')).toBe(2);
    expect(serial(false, '=DATE(2020,1,1)')).toBe(43831);
    // The design's recorded pin (Verification log), and the day before it as observed here. The
    // serials were not compared with any other program.
    expect(serial(false, '=DATE(1900,3,1)')).toBe(61);
    expect(serial(false, '=DATE(1900,2,28)')).toBe(60);
  });

  it('observed: the 1904 date system gives 0 for 1904-01-01 and 42369 for 2020-01-01', () => {
    expect(serial(true, '=DATE(1904,1,1)')).toBe(0);
    expect(serial(true, '=DATE(2020,1,1)')).toBe(42369);
  });

  it('observed: a loaded workbook with date1904 set gives the 1904 serial', () => {
    const loaded = loadWorkbook(workbook([sheetOf('S', [formula('A1', 'DATE(2020,1,1)')])], [], true));
    expect(loaded.engine.cellValue(at(0, 0))).toBe(42369);
    loaded.engine.destroy();
  });
});

describe('sheet names', () => {
  it('observed: the engine numbers integer-like sheet names first, in ascending numeric order', () => {
    const loaded = loadWorkbook(
      workbook([sheetOf('Alpha', []), sheetOf('10', []), sheetOf('2', []), sheetOf('Beta', [])]),
    );
    expect(['2', '10', 'Alpha', 'Beta'].map((sheetName) => loaded.engine.sheetId(sheetName))).toEqual([0, 1, 2, 3]);
    loaded.engine.destroy();
  });

  it('observed: sheet lookup compares lower-cased names', () => {
    const engine = buildEngineForTests({ Sheet1: [], Éa: [], 'straße': [] }, CONFIG, []);
    expect(engine.sheetId('sheet1')).toBe(0);
    expect(engine.sheetId('ÉA')).toBe(1);
    expect(engine.sheetId('STRASSE')).toBeUndefined();
    expect(engine.sheetId('STRAßE')).toBe(2);
  });

  it('observed: a model with two sheet names that differ only in letter case fails to build', () => {
    expect(() => buildEngineForTests({ S: [], s: [] }, CONFIG, [])).toThrow();
    expect(() => buildEngineForTests({ 'É': [], 'é': [] }, CONFIG, [])).toThrow();
  });
});

describe('text constants', () => {
  it('observed: a text constant that looks like a formula stays text after load', () => {
    const loaded = loadWorkbook(workbook([sheetOf('S', [text('A1', '=1+1')])]));
    expect(loaded.engine.cellValue(at(0, 0))).toBe('=1+1');
    loaded.engine.destroy();
  });
});
