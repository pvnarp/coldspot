import { describe, expect, it } from 'vitest';
import type { DefinedNameModel, WorkbookModel } from '../model/workbook';
import { buildEngineConfig } from './config';
import { expandNames, resolveName } from './formula/names';
import type { NameDefinition } from './formula/names';
import { buildEngineForTests } from './hyperformulaAdapter';
import type { EngineContent, EngineInstance, EngineNamedExpression, TestEngineInstance } from './hyperformulaAdapter';
import { loadWorkbook } from './loadWorkbook';

// Characterization tests for HyperFormula 3.5.0, read through the adapter (the only src/ file that
// imports the library). They record what the engine does, so that an engine upgrade that changes
// it fails here and sends us back to the design. The engine is built with `buildEngineConfig`
// (licenseKey 'gpl-v3', the design's limits and address mapping, library defaults otherwise).

function build(rows: EngineContent[][]): TestEngineInstance {
  return buildEngineForTests({ Sheet1: rows }, buildEngineConfig(false), []);
}

const HIGH_PRECISION_SUM = 0.1 + 0.2;
const HIGH_PRECISION = 1.2345678901234567;

function at(col: number): { sheet: number; row: number; col: number } {
  return { sheet: 0, row: 0, col };
}

describe('PR #19 review round 3, blocking 2', () => {
  // Constants as task 15.3 loads them: numbers as they are, an error constant as its code,
  // text as an apostrophe followed by the text.
  const loaded: EngineContent[] = [HIGH_PRECISION_SUM, HIGH_PRECISION, '#N/A', "'#N/A"];

  function buildAndRestore(): TestEngineInstance {
    const engine = build([[...loaded]]);
    engine.setCells(loaded.map((_content, col) => ({ address: at(col), content: 5 })));
    engine.setCells(loaded.map((content, col) => ({ address: at(col), content })));
    return engine;
  }

  it('getCellValue rounds a high-precision number, so it does not equal the imported number', () => {
    const engine = buildAndRestore();
    // Old expectation (spec assumption): toBe(0.30000000000000004) and toBe(1.2345678901234567).
    expect(engine.cellValue(at(0))).toBe(0.3);
    expect(engine.cellValue(at(1))).toBe(1.2345678901);
  });

  it('getCellValue returns an error object for a typed #N/A, not the code string', () => {
    const engine = buildAndRestore();
    // Old expectation (spec assumption): toBe('#N/A').
    expect(engine.cellValue(at(2))).toEqual({ errorType: 'NA' });
    const detail = engine.cellError(at(2));
    expect(detail?.type).toBe('NA');
    expect(detail?.value).toBe('#N/A');
  });

  it('getCellValue returns the string #N/A for the text "#N/A" (unchanged from the spec assumption)', () => {
    const engine = buildAndRestore();
    expect(engine.cellValue(at(3))).toBe('#N/A');
    expect(engine.cellError(at(3))).toBeUndefined();
  });

  it('getCellSerialized equals the exact content used to load each constant', () => {
    const engine = buildAndRestore();
    loaded.forEach((content, col) => {
      expect(engine.cellSerialized(at(col))).toBe(content);
    });
  });

  it('getCellSerialized separates a typed #N/A from the text "#N/A"', () => {
    const engine = buildAndRestore();
    expect(engine.cellSerialized(at(2))).not.toBe(engine.cellSerialized(at(3)));
  });

  it('getCellSerialized returns the load content for booleans, apostrophe text, empty text and an empty cell', () => {
    const contents: EngineContent[] = [true, false, "'abc", "'123", "'", "'=1+1", null];
    const engine = build([contents]);
    contents.forEach((content, col) => {
      expect(engine.cellSerialized(at(col))).toBe(content);
    });
  });
});

describe('PR #19 review round 3, blocking 3', () => {
  it('a #NULL! constant loaded as its code string is text, so B1 = A1 is text and not an error of type NULL', () => {
    const engine = build([['#NULL!', '=A1']]);
    // Old expectation (spec assumption): B1 is a DetailedCellError whose type is 'NULL'.
    expect(engine.cellValue(at(0))).toBe('#NULL!');
    expect(engine.cellValueType(at(0))).toBe('STRING');
    expect(engine.cellValue(at(1))).toBe('#NULL!');
    expect(engine.cellValueType(at(1))).toBe('STRING');
    expect(engine.cellSerialized(at(0))).toBe('#NULL!');
  });

  it('the error literal =#NULL! is a parse error in the engine, so it cannot be used to load a #NULL! constant', () => {
    const engine = build([['=#NULL!']]);
    expect(engine.cellValue(at(0))).toEqual({ errorType: 'ERROR' });
    const detail = engine.cellError(at(0));
    expect(detail?.type).toBe('ERROR');
    expect(detail?.message).toBe('Parsing error. Unknown error literal');
  });

  it('a formula over a #NULL! constant sees text: ISERROR is false and ISTEXT is true', () => {
    const engine = build([['#NULL!', '=ISERROR(A1)', '=ISTEXT(A1)']]);
    expect(engine.cellValue(at(1))).toBe(false);
    expect(engine.cellValue(at(2))).toBe(true);
  });
});

describe('PR #28 review round 1, blocking 6', () => {
  it('pinned: TRUE and FALSE passed at build time as boolean values evaluate as booleans, and are not formulas', () => {
    const engine = buildEngineForTests({ Sheet1: [['=TRUE', '=NOT(FALSE)', '=IF(false,1,2)']] }, buildEngineConfig(false), [
      { name: 'TRUE', expression: true },
      { name: 'FALSE', expression: false },
    ]);
    expect([0, 1, 2].map((col) => engine.cellValue(at(col)))).toEqual([true, true, 2]);
    expect(engine.namedExpressionFormula('TRUE')).toBeUndefined();
    expect(engine.namedExpressionFormula('FALSE')).toBeUndefined();
  });
});

const CONFIG = buildEngineConfig(false);

function cell(row: number, col: number): { sheet: number; row: number; col: number } {
  return { sheet: 0, row, col };
}

describe('PR #28 review round 2, blocking 1 (characterization)', () => {
  const workbookRate: EngineNamedExpression = { name: 'BaseRate', expression: '=10' };
  const localRate: EngineNamedExpression = { name: 'BaseRate', expression: '=1', scope: 0 };
  const payRate: EngineNamedExpression = { name: 'PayRate', expression: '=BaseRate*2', scope: 0 };
  const orders: EngineNamedExpression[][] = [
    [workbookRate, localRate, payRate],
    [localRate, workbookRate, payRate],
    [payRate, localRate, workbookRate],
    [payRate, workbookRate, localRate],
    [workbookRate, payRate, localRate],
    [localRate, payRate, workbookRate],
  ];

  it('observed: the body of a sheet-local name reads the workbook BaseRate (value 20, not 2), names passed at build time, every order', () => {
    for (const names of orders) {
      const engine = buildEngineForTests({ S: [['=PayRate']] }, CONFIG, names);
      expect(engine.cellValue(cell(0, 0))).toBe(20);
    }
  });

  it('observed: the same value 20 when the names are added after the build, every order', () => {
    for (const names of orders) {
      const engine = buildEngineForTests({ S: [['=PayRate']] }, CONFIG, []);
      for (const entry of names) engine.addNamedExpression(entry.name, String(entry.expression), entry.scope);
      expect(engine.cellValue(cell(0, 0))).toBe(20);
    }
  });

  it('observed: on sheet S a direct use of BaseRate is the local 1 and PayRate is 20', () => {
    const engine = buildEngineForTests({ S: [['=PayRate']] }, CONFIG, [workbookRate, localRate, payRate]);
    expect(engine.calculateFormula('=BaseRate', 0)).toBe(1);
    expect(engine.calculateFormula('=PayRate', 0)).toBe(20);
    expect(engine.namedExpressionFormula('PayRate', 0)).toBe('=BaseRate*2');
  });

  type Definition = [name: string, scope: string | null, reference: string];
  const W: Definition = ['BaseRate', null, '10'];
  const L: Definition = ['BaseRate', 'S', '1'];
  const P: Definition = ['PayRate', 'S', 'BaseRate*2'];

  it('observed: loadWorkbook gives 20 in every order of the three definitions, and marks all three usable', () => {
    // Old form: four of the six orders. New form: all six, the same list as the adapter tests.
    for (const order of [[W, L, P], [L, W, P], [P, L, W], [P, W, L], [W, P, L], [L, P, W]]) {
      const model: WorkbookModel = {
        fileName: 'x.xlsx',
        date1904: false,
        sheets: [{ name: 'S', visibility: 'visible', cells: [{ address: 'A1', kind: 'formula', formula: 'PayRate' }] }],
        names: order.map(([name, scope, reference]): DefinedNameModel => ({ name, scope, reference })),
        externalLinks: [],
      };
      const loaded = loadWorkbook(model);
      expect(loaded.engine.cellValue(cell(0, 0))).toBe(20);
      expect(loaded.names.map((n) => n.usable)).toEqual([true, true, true]);
      loaded.engine.destroy();
    }
  });

  it('observed: the name walk resolves BaseRate inside PayRate at workbook scope (value 20), and reports RAND when the workbook definition is RAND()', () => {
    // Old form: resolved to the sheet-local definition (value 2) and reported no RAND, an
    // untested assumption that local-first also holds inside a definition. New form: the walk
    // resolves a name inside a definition at workbook scope, as the engine does (20 above).
    // Why: PR #28 review round 2, blocking 1, owner decision 2026-11-24. The direct use of
    // BaseRate on S is still the local definition.
    const defs: NameDefinition[] = [
      { name: 'BaseRate', scope: null, text: 'RAND()', usable: true },
      { name: 'BaseRate', scope: 'S', text: '1', usable: true },
      { name: 'PayRate', scope: 'S', text: 'BaseRate*2', usable: true },
    ];
    expect(resolveName({ name: 'BaseRate' }, 'S', defs)).toEqual({
      name: 'BaseRate',
      scope: 'S',
      text: '1',
      usable: true,
    });
    const [expansion] = expandNames('PayRate', 'S', defs, () => true);
    expect(expansion?.volatile).toEqual(['RAND']);
    expect(expansion?.unsupported).toEqual([]);
  });
});

describe('PR #28 review round 2, blocking 2 (characterization)', () => {
  // A1 empty, C1 = 2 (the local cutoff cell), A2:A4 = 1, 3, 5, and the formula in B2. The correct
  // result for a cutoff of 2 is 3 then 5, and for a cutoff of 4 it is 5 alone.
  function model(formula: string): WorkbookModel {
    return {
      fileName: 'x.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'S',
          visibility: 'visible',
          cells: [
            { address: 'C1', kind: 'constant', value: { type: 'number', value: 2 } },
            { address: 'A2', kind: 'constant', value: { type: 'number', value: 1 } },
            { address: 'A3', kind: 'constant', value: { type: 'number', value: 3 } },
            { address: 'A4', kind: 'constant', value: { type: 'number', value: 5 } },
            { address: 'B2', kind: 'formula', formula },
          ],
        },
      ],
      names: [
        { name: 'Cutoff', scope: null, reference: '100' },
        { name: 'Cutoff', scope: 'S', reference: 'S!$C$1' },
      ],
      externalLinks: [],
    };
  }
  const workbookCutoff: EngineNamedExpression = { name: 'Cutoff', expression: '=100' };
  const localCutoff: EngineNamedExpression = { name: 'Cutoff', expression: '=S!$C$1', scope: 0 };

  function columnB(engine: EngineInstance): unknown[] {
    return [1, 2, 3].map((row) => engine.cellValue(cell(row, 1)));
  }
  function sheetRows(formula: string): EngineContent[][] {
    return [[null, null, 2], [1, '=' + formula], [3], [5]];
  }

  it('observed: through loadWorkbook a multi-row FILTER without array-range metadata gives 3, 5 after load, and 5 alone after C1 becomes 4', () => {
    // Old form: #N/A, #N/A, #N/A after load and after C1 becomes 4 (the workbook cutoff 100 was
    // kept, because the re-set skipped a formula with no arrayRange). New form: 3, 5, then 5.
    // Why: PR #28 review round 3, blocking 1. The loader now re-sets every anchor the engine
    // reports as an array, so the sheet-local Cutoff is used and followed.
    const loaded = loadWorkbook(model('FILTER(A2:A4,A2:A4>Cutoff)'));
    expect(columnB(loaded.engine)).toEqual([3, 5, null]);
    loaded.engine.setCells([{ address: cell(0, 2), content: 4 }]);
    expect(columnB(loaded.engine)).toEqual([5, null, null]);
    loaded.engine.destroy();
  });

  it('observed: through loadWorkbook a scalar SUM(FILTER(...)) uses the local cutoff (8) and follows C1 (5)', () => {
    const loaded = loadWorkbook(model('SUM(FILTER(A2:A4,A2:A4>Cutoff))'));
    expect(loaded.engine.cellValue(cell(1, 1))).toBe(8);
    loaded.engine.setCells([{ address: cell(0, 2), content: 4 }]);
    expect(loaded.engine.cellValue(cell(1, 1))).toBe(5);
    loaded.engine.destroy();
  });

  it('observed: names passed at build time, local first: the multi-row FILTER uses the local cutoff once (3, 5) but does not follow C1 = 4 (still 3, 5, correct is 5 alone)', () => {
    const engine = buildEngineForTests({ S: sheetRows('FILTER(A2:A4,A2:A4>Cutoff)') }, CONFIG, [localCutoff, workbookCutoff]);
    expect(columnB(engine)).toEqual([3, 5, null]);
    engine.setCells([{ address: cell(0, 2), content: 4 }]);
    expect(columnB(engine)).toEqual([3, 5, null]);
  });

  it('observed: names passed at build time, workbook first: the build itself throws on the multi-row FILTER', () => {
    expect(() =>
      buildEngineForTests({ S: sheetRows('FILTER(A2:A4,A2:A4>Cutoff)') }, CONFIG, [workbookCutoff, localCutoff]),
    ).toThrow('Value of the formula cell is not computed.');
  });

  it('observed: names passed at build time, either order: a scalar SUM(FILTER(...)) uses the local cutoff (8) and follows C1 (5)', () => {
    for (const names of [[workbookCutoff, localCutoff], [localCutoff, workbookCutoff]]) {
      const engine = buildEngineForTests({ S: sheetRows('SUM(FILTER(A2:A4,A2:A4>Cutoff))') }, CONFIG, names);
      expect(engine.cellValue(cell(1, 1))).toBe(8);
      engine.setCells([{ address: cell(0, 2), content: 4 }]);
      expect(engine.cellValue(cell(1, 1))).toBe(5);
    }
  });
});

describe('PR #28 review round 2, blocking 3 (characterization)', () => {
  // H1 = 0, H2 = 1, H3 = 2, and so on down to H20.
  function column(): EngineContent[][] {
    return Array.from({ length: 20 }, (_row, index) => [null, null, null, null, null, null, null, index]);
  }

  it('observed: calculateFormula evaluates at A1 of the given sheet, so ROW() is 1 and COLUMN() is 1', () => {
    const engine = buildEngineForTests({ S: column() }, CONFIG, []);
    expect(engine.calculateFormula('=ROW()', 0)).toBe(1);
    expect(engine.calculateFormula('=COLUMN()', 0)).toBe(1);
  });

  it('observed: INDEX($H$1:$H$20,ROW(),1) is H1 = 0, not H2 = 1', () => {
    const engine = buildEngineForTests({ S: column() }, CONFIG, []);
    expect(engine.calculateFormula('=INDEX($H$1:$H$20,ROW(),1)', 0)).toBe(0);
  });
});

describe('PR #28 review round 6 (characterization): isCellPartOfArray through the adapter', () => {
  // Rows 2 to 4 of column B are engine rows 1 to 3. `flags` reads the engine's array answer for
  // B1 to B5 (engine rows 0 to 4). In these cases the footprint is three rows, the size of the
  // range argument, and it does not change with the number of rows the result has.
  function flags(engine: EngineInstance, col: number, rows: number[]): boolean[] {
    return rows.map((row) => engine.isArrayCell(cell(row, col)));
  }
  const B1_TO_B5 = [0, 1, 2, 3, 4];
  function filterSheet(formula: string, b3: EngineContent = null): EngineContent[][] {
    return [[null, null, 2], [1, '=' + formula], [3, b3], [5]];
  }
  const FILTER_FORMULA = 'FILTER(A2:A4,A2:A4>C1)';

  it('observed (a): a two-row unannotated FILTER reports B2, B3 and B4 as array cells, and B1 and B5 not', () => {
    const engine = buildEngineForTests({ S: filterSheet('FILTER(A2:A4,A2:A4>2)') }, CONFIG, []);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, true, true, true, false]);
    expect([1, 2, 3].map((row) => engine.cellValue(cell(row, 1)))).toEqual([3, 5, null]);
  });

  it('observed (b): a blocked spill (99 in B3) reports the anchor B2 as an array with #SPILL!, and B3 and B4 not', () => {
    const engine = buildEngineForTests({ S: filterSheet('FILTER(A2:A4,A2:A4>2)', 99) }, CONFIG, []);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, true, false, false, false]);
    expect(engine.cellValue(cell(1, 1))).toEqual({ errorType: 'SPILL' });
    expect(engine.cellValue(cell(2, 1))).toBe(99);
  });

  it('observed (c): one match reports the anchor as an array, and the same three cells as (a)', () => {
    const engine = buildEngineForTests({ S: filterSheet('FILTER(A2:A4,A2:A4>4)') }, CONFIG, []);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, true, true, true, false]);
    expect(engine.cellValue(cell(1, 1))).toBe(5);
  });

  it('observed (d): no match (#N/A) reports the anchor as an array, and the same three cells as (a)', () => {
    const engine = buildEngineForTests({ S: filterSheet('FILTER(A2:A4,A2:A4>100)') }, CONFIG, []);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, true, true, true, false]);
    expect(engine.cellValue(cell(1, 1))).toEqual({ errorType: 'NA' });
  });

  it('observed (e): a spill that depends on ROW() in D3 reports D3, D4 and D5, and not D6', () => {
    const rows: EngineContent[][] = [[1], [2], [3, null, null, '=FILTER($A$1:$A$3,$A$1:$A$3<=ROW())']];
    const engine = buildEngineForTests({ S: rows }, CONFIG, []);
    expect(flags(engine, 3, [2, 3, 4, 5])).toEqual([true, true, true, false]);
    expect([2, 3, 4].map((row) => engine.cellValue(cell(row, 3)))).toEqual([1, 2, 3]);
  });

  it('observed (f): after setCells makes the result grow, shrink to one row and to no match, the engine still reports the same three cells, and the anchor stays an array', () => {
    const engine = buildEngineForTests({ S: filterSheet(FILTER_FORMULA) }, CONFIG, []);
    const values = (): unknown[] => [1, 2, 3].map((row) => engine.cellValue(cell(row, 1)));
    const setC1 = (content: number): void => engine.setCells([{ address: cell(0, 2), content }]);
    expect(values()).toEqual([3, 5, null]);
    setC1(0);
    expect(values()).toEqual([1, 3, 5]);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, true, true, true, false]);
    setC1(4);
    expect(values()).toEqual([5, null, null]);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, true, true, true, false]);
    setC1(100);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, true, true, true, false]);
    setC1(2);
    expect(values()).toEqual([3, 5, null]);
  });

  it('observed (g): a scalar SUM(FILTER(...)) reports no array cell at all', () => {
    const engine = buildEngineForTests({ S: filterSheet('SUM(FILTER(A2:A4,A2:A4>2))') }, CONFIG, []);
    expect(flags(engine, 1, B1_TO_B5)).toEqual([false, false, false, false, false]);
    expect(engine.cellValue(cell(1, 1))).toBe(8);
  });
});

describe('PR #29 review round 2, should fix (characterization): isParseFailure through the adapter', () => {
  it('observed: only a formula the engine could not parse is a parse failure; the error literal and a reader of an error are not', () => {
    const sheet: EngineContent[][] = [['=#ERROR!', '=SUM(', '=Table1[Amount]', '=A1+1', '=#N/A', '=NOSUCH(1)', '=1+', '=B1']];
    const engine = buildEngineForTests({ S: sheet }, CONFIG, []);
    // Column 7 reads the parse failure in column 1: it shows the same error and message, but it is
    // a readable formula with a precedent.
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((col) => engine.isParseFailure(cell(0, col)))).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(engine.isParseFailure(cell(5, 5))).toBe(false);
  });
});

describe('PR #29 review round 2, blocking 1 and 3 (characterization): arrayExtent through the adapter', () => {
  // The engine reports, for any cell of an array, the anchor and the rectangle it reserves.
  function extent(engine: EngineInstance, row: number, col: number): string {
    const found = engine.arrayExtent(cell(row, col));
    if (found === undefined) return 'none';
    const { anchor, range } = found;
    return `${anchor.row},${anchor.col} in ${range.start.row},${range.start.col}:${range.end.row},${range.end.col}`;
  }

  it('observed: adjacent spills each report their own anchor and rectangle, and an unrelated cell reports none', () => {
    const sheet: EngineContent[][] = [['=SEQUENCE(3)', '=SEQUENCE(1,2)'], [null, '=1/0']];
    const engine = buildEngineForTests({ S: sheet }, CONFIG, []);
    expect(extent(engine, 0, 0)).toBe('0,0 in 0,0:2,0');
    expect(extent(engine, 2, 0)).toBe('0,0 in 0,0:2,0');
    expect(extent(engine, 0, 1)).toBe('0,1 in 0,1:0,2');
    expect(extent(engine, 0, 2)).toBe('0,1 in 0,1:0,2');
    expect(extent(engine, 1, 1)).toBe('none');
    expect(extent(engine, 5, 5)).toBe('none');
  });

  it('observed: a blocked spill reports the anchor cell only, and the blocker reports none', () => {
    const engine = buildEngineForTests({ S: [['=SEQUENCE(3)'], [99]] }, CONFIG, []);
    expect(extent(engine, 0, 0)).toBe('0,0 in 0,0:0,0');
    expect(extent(engine, 1, 0)).toBe('none');
  });

  it('observed: a member of a horizontal spill below a separate horizontal spill reports its own anchor', () => {
    const sheet: EngineContent[][] = [[null, null, '=SEQUENCE(1,2)'], [null, '=SEQUENCE(1,3)']];
    const engine = buildEngineForTests({ S: sheet }, CONFIG, []);
    expect(extent(engine, 1, 3)).toBe('1,1 in 1,1:1,3');
    expect(extent(engine, 0, 3)).toBe('0,2 in 0,2:0,3');
    expect(extent(engine, 1, 2)).toBe('1,1 in 1,1:1,3');
  });
});

// Owner decision "Cyclic spill read as an array" (docs/decisions.md, 2026-11-25): a formula that
// spills over its own range, read as an array by another formula, makes buildFromSheets throw. The
// load then fails with load_exception, like any build exception. Found by Property 4.
describe('HyperFormula 3.5.0: a spill over its own range, read as an array', () => {
  const sortAtA1: EngineContent[][] = [['=SORT(A1:A3)']];
  const withReader = (reader: string): EngineContent[][] => [['=SORT(A1:A3)'], [null], [null], [null, reader]];

  it('observed: the build throws "Unknown array" for each reader that takes the range as an array', () => {
    for (const reader of ['=A1:A3', '=A1:A3*1', '=A1:OFFSET(A1,2,0)', '=SORT(A1:A3)', '=XLOOKUP(1,A1:A3,A1:A3)']) {
      expect(() => buildEngineForTests({ S: withReader(reader) }, CONFIG, []), reader).toThrow('Unknown array');
    }
  });

  it('observed: the spill alone, and a reader that takes a scalar, both build', () => {
    const alone = buildEngineForTests({ S: sortAtA1 }, CONFIG, []);
    alone.destroy();
    const summed = buildEngineForTests({ S: withReader('=SUM(A1:A3)') }, CONFIG, []);
    summed.destroy();
    const readerAlone = buildEngineForTests({ S: [[null], [null], [null], [null, '=A1:A3']] }, CONFIG, []);
    readerAlone.destroy();
  });
});

// Owner decision "Sheet-scoped names with OFFSET" (docs/decisions.md, 2026-11-25; design `load`
// steps 3 and 5): a formula that calls OFFSET and uses a sheet-scoped name makes the name's add
// throw when the formula is built with the sheet, and loads when it is written after the names.
describe('HyperFormula 3.5.0: a sheet-scoped name used beside OFFSET', () => {
  const CONFIG_1900 = buildEngineConfig(false);
  const BOOLEANS: EngineNamedExpression[] = [
    { name: 'TRUE', expression: true },
    { name: 'FALSE', expression: false },
  ];
  const rows = (d1: EngineContent): EngineContent[][] => [[1, null, null, d1, '=D1*2'], [2], [3]];

  it('observed: adding the scoped name throws when the formula was built with the sheet', () => {
    const engine = buildEngineForTests({ Sheet1: rows('=Rate+OFFSET(A1,1,0)') }, CONFIG_1900, BOOLEANS);
    try {
      expect(() => engine.addNamedExpression('Rate', '=5', 0)).toThrow('There is no AST with such key in the cache');
    } finally {
      engine.destroy();
    }
  });

  it('observed: built empty and written after the name, it gives the right value', () => {
    const engine = buildEngineForTests({ Sheet1: rows(null) }, CONFIG_1900, BOOLEANS);
    try {
      engine.addNamedExpression('Rate', '=5', 0);
      engine.setCells([{ address: { sheet: 0, row: 0, col: 3 }, content: '=Rate+OFFSET(A1,1,0)' }]);
      expect(engine.cellValue({ sheet: 0, row: 0, col: 3 })).toBe(7);
      expect(engine.cellValue({ sheet: 0, row: 0, col: 4 })).toBe(14);
    } finally {
      engine.destroy();
    }
  });
});
