// Typed fixtures for the bundled sample workbooks. Everything here is invented test material:
// no real person, company, product or figure, and nothing from any real filing.
// Formulas are written without the leading "=", as they appear in the package XML.

export type CachedValue = number | string | boolean | { error: string };

export type CellFixture =
  | { kind: 'text'; ref: string; text: string }
  | { kind: 'number'; ref: string; value: number }
  | {
      kind: 'formula';
      ref: string;
      formula: string;
      cached: CachedValue | null;
      /** Set on the first cell of an array formula: the range the array fills, such as "E2:E4". */
      arrayRef?: string;
      /**
       * A shared formula: the master carries the text and `ref`, a dependent has an empty
       * `formula` and is written as only `t="shared"` and `si`.
       */
      shared?: { si: number; ref?: string };
    };

export interface SheetFixture {
  name: string;
  cells: CellFixture[];
  /** A pivot table is written as raw package XML on this sheet. */
  pivotTable?: boolean;
  /** Sheet visibility. Absent means visible. */
  state?: 'hidden' | 'veryHidden';
}

export interface DefinedNameFixture {
  name: string;
  refersTo: string;
  /** Zero-based index of the sheet the name belongs to. Absent means workbook scope. */
  localSheetId?: number;
}

export interface ExternalLinkFixture {
  /** The target file name written in the link part. The file does not exist. */
  target: string;
  sheetNames: string[];
  cells: { sheet: number; ref: string; value: number }[];
}

export interface WorkbookFixture {
  fileName: string;
  sheets: SheetFixture[];
  definedNames: DefinedNameFixture[];
  externalLinks: ExternalLinkFixture[];
  /** Writes `xl/vbaProject.bin` as an invented placeholder, not a real VBA project. */
  macroPart: boolean;
}

const text = (ref: string, value: string): CellFixture => ({ kind: 'text', ref, text: value });
const num = (ref: string, value: number): CellFixture => ({ kind: 'number', ref, value });
const formula = (ref: string, f: string, cached: CachedValue | null, arrayRef?: string): CellFixture =>
  arrayRef === undefined
    ? { kind: 'formula', ref, formula: f, cached }
    : { kind: 'formula', ref, formula: f, cached, arrayRef };
const sharedMaster = (ref: string, f: string, range: string, cached: CachedValue): CellFixture => ({
  kind: 'formula',
  ref,
  formula: f,
  cached,
  shared: { si: 0, ref: range },
});
const sharedDependent = (ref: string, cached: CachedValue): CellFixture => ({
  kind: 'formula',
  ref,
  formula: '',
  cached,
  shared: { si: 0 },
});

export const COMMISSION_BASIC: WorkbookFixture = {
  fileName: 'commission-basic.xlsx',
  macroPart: false,
  externalLinks: [],
  definedNames: [],
  sheets: [
    {
      name: 'Commission',
      cells: [
        text('A1', 'Rep'),
        text('B1', 'Sales'),
        text('C1', 'Rate'),
        text('D1', 'Commission'),
        text('E1', 'Paid'),
        text('F1', 'Cap'),
        text('A2', 'Rep 1'),
        num('B2', 12000),
        formula('C2', 'VLOOKUP(B2,Rates!$A$2:$B$4,2,TRUE)', 0.02),
        formula('D2', 'B2*C2', 240),
        formula('E2', 'MIN(D2,$F$2)', 240),
        num('F2', 5000),
        text('A3', 'Rep 2'),
        num('B3', 48000),
        formula('C3', 'VLOOKUP(B3,Rates!$A$2:$B$4,2,TRUE)', 0.05),
        formula('D3', 'B3*C3', 2400),
        formula('E3', 'MIN(D3,$F$2)', 2400),
        text('A4', 'Rep 3'),
        num('B4', 75000),
        formula('C4', 'VLOOKUP(B4,Rates!$A$2:$B$4,2,TRUE)', 0.08),
        formula('D4', 'B4*C4', 6000),
        formula('E4', 'MIN(D4,$F$2)', 5000),
        text('A5', 'Rep 4'),
        num('B5', 9000),
        formula('C5', 'VLOOKUP(B5,Rates!$A$2:$B$4,2,TRUE)', 0.02),
        formula('D5', 'B5*C5', 180),
        formula('E5', 'MIN(D5,$F$2)', 180),
        text('A7', 'Total'),
        formula('B7', 'SUM(B2:B5)', 144000),
        formula('D7', 'SUM(D2:D5)', 8820),
        formula('E7', 'SUM(E2:E5)', 7820),
      ],
    },
    {
      name: 'Rates',
      cells: [
        text('A1', 'Sales from'),
        text('B1', 'Rate'),
        num('A2', 0),
        num('B2', 0.02),
        num('A3', 25000),
        num('B3', 0.05),
        num('A4', 50000),
        num('B4', 0.08),
      ],
    },
  ],
};

export const FINDINGS_TOUR: WorkbookFixture = {
  fileName: 'findings-tour.xlsx',
  macroPart: true,
  externalLinks: [
    {
      target: 'invented-prices.xlsx',
      sheetNames: ['Prices'],
      cells: [{ sheet: 0, ref: 'B2', value: 42 }],
    },
  ],
  definedNames: [
    // A defined name called TRUE.
    { name: 'TRUE', refersTo: 'Data!$A$2' },
    // A defined name whose definition uses LOOKUP.
    { name: 'LastKey', refersTo: 'LOOKUP(9.99E+307,Data!$A$2:$A$4)' },
    // Two defined names that use each other.
    { name: 'NameA', refersTo: 'NameB+1' },
    { name: 'NameB', refersTo: 'NameA+1' },
    // A name that belongs to the first sheet (Tour) only.
    { name: 'LocalRate', refersTo: 'Data!$B$2', localSheetId: 0 },
  ],
  sheets: [
    {
      name: 'Tour',
      cells: [
        text('A1', 'Feature'),
        text('B1', 'Formula'),
        text('E1', 'Array formula (E2:E4)'),
        text('A2', 'Unsorted approximate VLOOKUP'),
        formula('B2', 'VLOOKUP(15,Data!A2:B4,2,TRUE)', 200),
        formula('E2', 'Data!A2:A4*2', 60, 'E2:E4'),
        text('A3', 'RANK (unsupported function)'),
        formula('B3', 'RANK(Data!A2,Data!A2:A4)', 1),
        num('E3', 20),
        text('A4', 'LOOKUP over an unsorted range'),
        formula('B4', 'LOOKUP(15,Data!A2:A4,Data!B2:B4)', 200),
        num('E4', 40),
        text('A5', 'Reference to another file'),
        formula('B5', '[1]Prices!$B$2*2', 84),
        text('A6', 'Circular pair, first cell'),
        formula('B6', 'B7+1', 0),
        text('A7', 'Circular pair, second cell'),
        formula('B7', 'B6+1', 0),
        text('A8', 'Division by zero'),
        formula('B8', '100/0', { error: '#DIV/0!' }),
        text('A9', 'Defined name TRUE'),
        formula('B9', 'TRUE', true),
        text('A10', 'Volatile function NOW'),
        formula('B10', 'NOW()', 36526.5),
        text('A11', 'MATCH with an empty-text third argument'),
        formula('B11', 'MATCH(20,Data!A2:A4,"")', 3),
        text('A12', 'Defined name that uses LOOKUP'),
        formula('B12', 'LastKey+1', 21),
        text('A13', 'Defined names that use each other'),
        formula('B13', 'NameA', 0),
        text('A14', 'VLOOKUP over a table of one cell'),
        formula('B14', 'VLOOKUP(30,Data!A2:A2,1,FALSE)', 30),
        text('A15', 'Formula with no cached value'),
        formula('B15', 'SUM(Data!B2:B4)', null),
        text('A16', 'Function stored with an _xlfn. prefix'),
        formula('B16', '_xlfn.IFS(Data!A2>20,"high",TRUE,"low")', 'high'),
        text('A17', 'Call with a trailing argument comma'),
        formula('B17', 'MATCH(2,Data!A2:A4,)', { error: '#N/A' }),
        text('A18', 'Sheet-local defined name'),
        formula('B18', 'LocalRate*2', 200),
        text('G1', 'Shared formula (G2:G4)'),
        sharedMaster('G2', 'Data!A2*3', 'G2:G4', 90),
        sharedDependent('G3', 30),
        sharedDependent('G4', 60),
      ],
    },
    {
      name: 'Data',
      pivotTable: true,
      cells: [
        text('A1', 'Key'),
        text('B1', 'Value'),
        num('A2', 30),
        num('B2', 100),
        num('A3', 10),
        num('B3', 200),
        num('A4', 20),
        num('B4', 300),
        // Cells of the pivot table output, written as plain values.
        text('D1', 'Row Labels'),
        text('E1', 'Sum of Value'),
        num('D2', 30),
        num('E2', 100),
        num('D3', 10),
        num('E3', 200),
        num('D4', 20),
        num('E4', 300),
        text('D5', 'Grand Total'),
        num('E5', 600),
      ],
    },
    {
      name: 'Archive',
      state: 'hidden',
      cells: [text('A1', 'Old key'), num('A2', 1)],
    },
    {
      name: 'Scratch',
      state: 'veryHidden',
      cells: [text('A1', 'Scratch key'), num('A2', 2)],
    },
  ],
};

export const WORKBOOKS: WorkbookFixture[] = [COMMISSION_BASIC, FINDINGS_TOUR];
