// Typed fixtures for the bundled sample workbooks. Everything here is invented test material:
// no real person, company, product or figure, and nothing from any real filing.
// Formulas are written without the leading "=", as they appear in the package XML.

import { sourceCopy } from './aiBuiltSource.ts';
import type { CellEdit } from './aiBuiltSource.ts';
import type { ZipEntry } from './package.ts';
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
  /** A package copied from elsewhere, used as it is instead of one built from the fields above. */
  entries?: () => ZipEntry[];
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

// The AI-built commission sheet: the owner's package with every formula, style and part as the AI
// assistant wrote it. Only the input values and the title are set (Requirement 18, criterion 21):
// month 1 is 10,000,000 and months 2 to 12 are 0 (PR #52 review round 1, blocking 1).
const MONTH_ROWS: number[] = Array.from({ length: 12 }, (_, i) => 19 + i);
const BAND_COLUMNS: string[] = ['E', 'F', 'G', 'H', 'I'];

function monthInputs(): Map<string, CellEdit> {
  return new Map(
    MONTH_ROWS.map((row): [string, CellEdit] => [`B${row}`, { kind: 'number', value: row === 19 ? 10_000_000 : 0 }]),
  );
}

// A fixture whose package is a copy of the owner's, so it has no sheets of its own here.
function sourceFixture(fileName: string, edits: () => Map<string, CellEdit>): WorkbookFixture {
  return {
    fileName,
    macroPart: false,
    externalLinks: [],
    definedNames: [],
    sheets: [],
    entries: (): ZipEntry[] => sourceCopy(edits()),
  };
}

export const COMMISSION_AI_BUILT: WorkbookFixture = sourceFixture('commission-ai-built.xlsx', monthInputs);

// The correct commission sheet: the same package, sheet name and cell addresses, so its rule binds
// the same cells. The rate is the plan's printed 0.067019% as a constant. Each band holds its share
// of the cumulative revenue, and each month pays the rate times each band's factor times the change
// in that share from the month before, so reversed revenue is deducted. The top band has no maximum
// (PR #52 review round 1, blocking 3), so it does not read the band end in F15.
function correctEdits(): Map<string, CellEdit> {
  const edits = monthInputs();
  const formula = (ref: string, text: string): void => {
    edits.set(ref, { kind: 'formula', formula: text });
  };
  edits.set('B7', { kind: 'number', value: 0.00067019 });
  const top = BAND_COLUMNS.length - 1;
  for (const row of MONTH_ROWS) {
    BAND_COLUMNS.forEach((column, index) => {
      const grid = 11 + index;
      const upper = index === top ? `C${row}` : `MIN(C${row},$F$${grid})`;
      formula(`${column}${row}`, `MAX(0,${upper}-MAX(0,$E$${grid}))`);
    });
    const change = (column: string, grid: number): string =>
      row === 19 ? `${column}${row}*$D$${grid}` : `(${column}${row}-${column}${row - 1})*$D$${grid}`;
    const sum = BAND_COLUMNS.map((column, index) => change(column, 11 + index)).join('+');
    formula(`K${row}`, `(${sum})*$B$7`);
  }
  for (const column of BAND_COLUMNS) formula(`${column}31`, `${column}30`);
  return edits;
}

export const COMMISSION_CORRECT: WorkbookFixture = sourceFixture('commission-correct.xlsx', correctEdits);

// The planted pair, built from one fixture so both copies share their addresses. The tiers are
// invented. The planted copy leaves the base commission of tier 3 (Plan!$E$4) out of its last branch.
const PLAN_ROWS: { tier: number; from: number; to: number | null; rate: number }[] = [
  { tier: 1, from: 0, to: 50_000, rate: 0.08 },
  { tier: 2, from: 50_000, to: 100_000, rate: 0.1 },
  { tier: 3, from: 100_000, to: null, rate: 0.12 },
];
const DEALS: { rep: string; amount: number }[] = [
  ['R01', 21000], ['R01', 17500], ['R02', 44800], ['R02', 12250], ['R03', 63100], ['R04', 30500],
  ['R04', 28000], ['R04', 9400], ['R05', 52600], ['R06', 15900], ['R06', 22300], ['R07', 97500],
  ['R08', 78200], ['R09', 8800], ['R09', 33300], ['R09', 26700], ['R10', 47900], ['R10', 41100],
].map(([rep, amount]) => ({ rep: String(rep), amount: Number(amount) }));
const REPS: string[] = Array.from({ length: 10 }, (_, i) => `R${String(i + 1).padStart(2, '0')}`);

// Commission earned below tiers 2 and 3, as the Plan sheet computes them.
const BELOW_TIER_2 = 0 + (50_000 - 0) * 0.08;
const BELOW_TIER_3 = BELOW_TIER_2 + (100_000 - 50_000) * 0.1;

function plantedCommission(sales: number, clean: boolean): number {
  if (sales <= 50_000) return sales * 0.08;
  if (sales <= 100_000) return BELOW_TIER_2 + (sales - 50_000) * 0.1;
  return (clean ? BELOW_TIER_3 : 0) + (sales - 100_000) * 0.12;
}

function plantedFixture(fileName: string, clean: boolean): WorkbookFixture {
  const plan: CellFixture[] = [
    text('A1', 'Tier'),
    text('B1', 'From'),
    text('C1', 'To'),
    text('D1', 'Rate'),
    text('E1', 'Commission earned below this tier'),
  ];
  PLAN_ROWS.forEach((row, index) => {
    const r = index + 2;
    plan.push(num(`A${r}`, row.tier), num(`B${r}`, row.from));
    if (row.to !== null) plan.push(num(`C${r}`, row.to));
    plan.push(num(`D${r}`, row.rate));
    if (index === 0) plan.push(num(`E${r}`, 0));
    else plan.push(formula(`E${r}`, `E${r - 1}+(C${r - 1}-B${r - 1})*D${r - 1}`, index === 1 ? BELOW_TIER_2 : BELOW_TIER_3));
  });

  const deals: CellFixture[] = [text('A1', 'Rep'), text('B1', 'Amount'), text('C1', 'Stage')];
  DEALS.forEach((deal, index) => {
    const r = index + 2;
    deals.push(text(`A${r}`, deal.rep), num(`B${r}`, deal.amount), text(`C${r}`, 'Closed Won'));
  });

  const statement: CellFixture[] = [text('A1', 'Rep'), text('B1', 'Monthly sales'), text('C1', 'Commission')];
  let totalSales = 0;
  let totalPay = 0;
  REPS.forEach((rep, index) => {
    const r = index + 2;
    const sales = DEALS.filter((deal) => deal.rep === rep).reduce((sum, deal) => sum + deal.amount, 0);
    const pay = plantedCommission(sales, clean);
    totalSales += sales;
    totalPay += pay;
    const lastBranch = clean ? `Plan!$E$4+(B${r}-Plan!$B$4)*Plan!$D$4` : `(B${r}-Plan!$B$4)*Plan!$D$4`;
    statement.push(
      text(`A${r}`, rep),
      formula(`B${r}`, `SUMIFS(Deals!$B:$B,Deals!$A:$A,A${r},Deals!$C:$C,"Closed Won")`, sales),
      formula(
        `C${r}`,
        `IF(B${r}<=Plan!$C$2,B${r}*Plan!$D$2,IF(B${r}<=Plan!$C$3,Plan!$E$3+(B${r}-Plan!$B$3)*Plan!$D$3,${lastBranch}))`,
        pay,
      ),
    );
  });
  statement.push(text('A12', 'Total'), formula('B12', 'SUM(B2:B11)', totalSales), formula('C12', 'SUM(C2:C11)', totalPay));

  return {
    fileName,
    macroPart: false,
    externalLinks: [],
    definedNames: [],
    sheets: [
      { name: 'Plan', cells: plan },
      { name: 'Deals', cells: deals },
      { name: 'Statement', cells: statement },
    ],
  };
}

export const PLANTED_MORE_SALES_LESS_PAY: WorkbookFixture = plantedFixture('planted-more-sales-less-pay.xlsx', false);
export const PLANTED_CLEAN: WorkbookFixture = plantedFixture('planted-clean.xlsx', true);

export const WORKBOOKS: WorkbookFixture[] = [
  COMMISSION_BASIC,
  FINDINGS_TOUR,
  COMMISSION_AI_BUILT,
  COMMISSION_CORRECT,
  PLANTED_MORE_SALES_LESS_PAY,
  PLANTED_CLEAN,
];
