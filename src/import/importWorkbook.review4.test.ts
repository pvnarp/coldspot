import { describe, expect, it } from 'vitest';
import { buildZip } from '../testing/packageBuilder';
import { relationshipsXml, worksheetXml, xlsxParts } from '../testing/xlsxParts';
import { importWorkbook, type ImportOutcome } from './importWorkbook';
import { shiftFormula } from './shiftFormula';

// Tests for the review of pull request 26, round 4. Each name starts with the item of the review.
// The packages are built in memory from invented XML.

const UNREADABLE = { ok: false, rejection: { code: 'unreadable' } } as const;

function row(index: number, cells: string): string {
  return `<row r="${String(index)}">${cells}</row>`;
}

function oneSheet(rows: string): Uint8Array {
  return buildZip(
    xlsxParts([
      { name: 'Data', xml: worksheetXml(rows) },
      { name: 'My Data', xml: worksheetXml(row(1, '<c r="A1"><v>1</v></c>')) },
    ]),
  );
}

function formulasOf(outcome: ImportOutcome, sheetIndex = 0): Record<string, string> {
  if (!outcome.ok) throw new Error(`rejected with ${outcome.rejection.code}`);
  const result: Record<string, string> = {};
  for (const item of outcome.model.sheets[sheetIndex]?.cells ?? []) {
    if (item.kind === 'formula') result[item.address] = item.formula;
  }
  return result;
}

// A shared group B1:B2 whose master text is given as it appears inside the element.
function sharedGroup(masterText: string): string {
  return (
    row(1, `<c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">${masterText}</f><v>0</v></c>`) +
    row(2, `<c r="B2"><f t="shared" si="0"/><v>0</v></c>`)
  );
}

function filledDown(masterText: string): Record<string, string> {
  return formulasOf(importWorkbook(oneSheet(sharedGroup(masterText)), 'book.xlsx'));
}

interface ShiftCase {
  readonly formula: string;
  readonly columns: number;
  readonly rows: number;
  readonly expected: string;
}

const BLOCKING_CASES: readonly ShiftCase[] = [
  // Review blocking 1: the first end has no sheet and the second names one.
  { formula: 'SUM($A1:Data!B5)', columns: 0, rows: 1, expected: 'SUM($A2:Data!B6)' },
  { formula: 'SUM($A1:Data!B5)', columns: 1, rows: 0, expected: 'SUM($A1:Data!C5)' },
  { formula: 'SUM(A1:Data!B5)', columns: 0, rows: 1, expected: 'SUM(A2:Data!B6)' },
  // The same shape with a quoted second sheet is not listed: the existing test for `Q1:'Q 4'!B5`
  // reads it as a 3D prefix, so the first end stays (see the limits in shiftFormula.ts).
  // The sheet is named once and covers the whole range.
  { formula: 'SUM(Data!A1:B5)', columns: 0, rows: 1, expected: 'SUM(Data!A2:B6)' },
  { formula: 'SUM(Data!A1:Data!B5)', columns: 1, rows: 1, expected: 'SUM(Data!B2:Data!C6)' },
  { formula: "SUM('My Data'!A1:'My Data'!B5)", columns: 0, rows: 1, expected: "SUM('My Data'!A2:'My Data'!B6)" },
  // Review blocking 2: a sheet name the tokenizer splits, and whitespace around the colon.
  { formula: 'SUM(2025Q1!1:2025Q1!5)', columns: 0, rows: 1, expected: 'SUM(2025Q1!2:2025Q1!6)' },
  { formula: 'SUM(2025Q1!A1:B2)', columns: 0, rows: 1, expected: 'SUM(2025Q1!A2:B3)' },
  { formula: 'SUM(2025Q1!A1:2025Q1!B2)', columns: 1, rows: 1, expected: 'SUM(2025Q1!B2:2025Q1!C3)' },
  { formula: 'SUM(Data!A : Data!B)', columns: 1, rows: 0, expected: 'SUM(Data!B : Data!C)' },
  { formula: 'SUM(Data!A1 : Data!B5)', columns: 0, rows: 1, expected: 'SUM(Data!A2 : Data!B6)' },
  { formula: 'SUM(Data!1 : Data!5)', columns: 0, rows: 1, expected: 'SUM(Data!2 : Data!6)' },
  // 3D prefixes and link prefixes are never shifted.
  { formula: 'SUM(Q1:Q4!B5)', columns: 0, rows: 1, expected: 'SUM(Q1:Q4!B6)' },
  { formula: 'SUM(Jan:Dec!B5)', columns: 0, rows: 1, expected: 'SUM(Jan:Dec!B6)' },
  { formula: 'SUM(Sheet1:Sheet3!A1:B2)', columns: 0, rows: 1, expected: 'SUM(Sheet1:Sheet3!A2:B3)' },
  { formula: "SUM('Jan':'Dec Plan'!B4)", columns: 0, rows: 1, expected: "SUM('Jan':'Dec Plan'!B5)" },
  { formula: 'SUM(Jan:2025Q4!B4)', columns: 0, rows: 1, expected: 'SUM(Jan:2025Q4!B5)' },
  { formula: '[1]Sheet1!A1', columns: 0, rows: 1, expected: '[1]Sheet1!A2' },
  { formula: '[0]!Name+A1', columns: 0, rows: 1, expected: '[0]!Name+A2' },
  { formula: "'[1]Sheet1'!A1+[1]2025Q1!B4", columns: 1, rows: 0, expected: "'[1]Sheet1'!B1+[1]2025Q1!C4" },
];

const UNCHANGED_BEHAVIOUR: readonly ShiftCase[] = [
  { formula: 'A1&"A1"&TAX*LOG10(A1)', columns: 0, rows: 1, expected: 'A2&"A1"&TAX*LOG10(A2)' },
  { formula: "SUM('Q1'!A1,\"Data!A1\")", columns: 0, rows: 1, expected: "SUM('Q1'!A2,\"Data!A1\")" },
  { formula: 'SUM(Sales[Amount])+A1+Table1[[#Headers],[A1]]', columns: 0, rows: 1, expected: 'SUM(Sales[Amount])+A2+Table1[[#Headers],[A1]]' },
  { formula: 'SUM(A:B)+SUM(1:3)+SUM($A:C)+SUM(2:$4)', columns: 1, rows: 1, expected: 'SUM(B:C)+SUM(2:4)+SUM($A:D)+SUM(3:$4)' },
  { formula: '$A$1+A$1+$A1+A1+1+Rate', columns: 1, rows: 1, expected: '$A$1+B$1+$A2+B2+1+Rate' },
  { formula: 'SUM(A1:B5)+Data!A1', columns: 1, rows: 1, expected: 'SUM(B2:C6)+Data!B2' },
];

describe('PR #26 review round 4, blocking 1 and 2: the shifter reads each operand with readQualifier', () => {
  for (const item of BLOCKING_CASES) {
    it(`shifts ${item.formula} by (${String(item.columns)}, ${String(item.rows)})`, () => {
      expect(shiftFormula(item.formula, item.columns, item.rows)).toBe(item.expected);
    });
  }

  for (const item of UNCHANGED_BEHAVIOUR) {
    it(`control: shifts ${item.formula} as before`, () => {
      expect(shiftFormula(item.formula, item.columns, item.rows)).toBe(item.expected);
    });
  }

  it('fills the main shapes down a shared group through importWorkbook', () => {
    expect(filledDown('SUM($A1:Data!B5)')).toEqual({ B1: 'SUM($A1:Data!B5)', B2: 'SUM($A2:Data!B6)' });
    expect(filledDown('SUM(Data!A1:B5)')).toEqual({ B1: 'SUM(Data!A1:B5)', B2: 'SUM(Data!A2:B6)' });
    expect(filledDown('SUM(Data!A1:Data!B5)')).toEqual({ B1: 'SUM(Data!A1:Data!B5)', B2: 'SUM(Data!A2:Data!B6)' });
    expect(filledDown("SUM('My Data'!A1:'My Data'!B5)")).toEqual({
      B1: "SUM('My Data'!A1:'My Data'!B5)",
      B2: "SUM('My Data'!A2:'My Data'!B6)",
    });
    expect(filledDown('SUM(2025Q1!1:2025Q1!5)')).toEqual({ B1: 'SUM(2025Q1!1:2025Q1!5)', B2: 'SUM(2025Q1!2:2025Q1!6)' });
    expect(filledDown('SUM(2025Q1!A1:B2)')).toEqual({ B1: 'SUM(2025Q1!A1:B2)', B2: 'SUM(2025Q1!A2:B3)' });
    expect(filledDown('SUM(Data!A1 : Data!B5)')).toEqual({ B1: 'SUM(Data!A1 : Data!B5)', B2: 'SUM(Data!A2 : Data!B6)' });
    expect(filledDown('SUM(Q1:Q4!B5)')).toEqual({ B1: 'SUM(Q1:Q4!B5)', B2: 'SUM(Q1:Q4!B6)' });
    expect(filledDown("SUM('Jan':'Dec Plan'!B4)")).toEqual({
      B1: "SUM('Jan':'Dec Plan'!B4)",
      B2: "SUM('Jan':'Dec Plan'!B5)",
    });
    expect(filledDown('SUM([1]Sheet1!A1)')).toEqual({ B1: 'SUM([1]Sheet1!A1)', B2: 'SUM([1]Sheet1!A2)' });
  });
});

describe('PR #26 review round 4, should fix 3: a closing tag inside CDATA does not end the element', () => {
  const master = '<![CDATA[SUBSTITUTE(A1,"</f>","")]]>';

  it('keeps a closing formula tag inside CDATA in a shared master and its follower', () => {
    expect(filledDown(master)).toEqual({ B1: 'SUBSTITUTE(A1,"</f>","")', B2: 'SUBSTITUTE(A2,"</f>","")' });
  });

  it('keeps a closing cell tag inside CDATA in a shared master and its follower', () => {
    expect(filledDown('<![CDATA[SUBSTITUTE(A1,"</c>","")]]>')).toEqual({
      B1: 'SUBSTITUTE(A1,"</c>","")',
      B2: 'SUBSTITUTE(A2,"</c>","")',
    });
  });

  it('keeps a closing formula tag inside CDATA in an ordinary formula with a character reference', () => {
    const rows = row(1, `<c r="A1"><v>1</v></c><c r="B1"><f>${master}&amp;"&#x1F600;"</f><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'SUBSTITUTE(A1,"</f>","")&"\u{1F600}"',
    });
  });
});

describe('PR #26 review round 4, should fix 4: a numeric reference outside Unicode is unreadable', () => {
  it('gives unreadable for a formula, a shared master and a decimal reference', () => {
    const ordinary = (text: string): Uint8Array =>
      oneSheet(row(1, `<c r="A1"><v>1</v></c><c r="B1"><f>${text}</f><v>0</v></c>`));
    expect(importWorkbook(ordinary('IF(A1="&#x110000;",1,0)'), 'book.xlsx')).toEqual(UNREADABLE);
    expect(importWorkbook(ordinary('IF(A1="&#1114112;",1,0)'), 'book.xlsx')).toEqual(UNREADABLE);
    expect(importWorkbook(oneSheet(sharedGroup('IF(A1="&#x110000;",1,0)')), 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('gives unreadable for a sheet name', () => {
    const bytes = buildZip(
      xlsxParts([{ name: 'Da&#x110000;ta', xml: worksheetXml(row(1, '<c r="A1"><v>1</v></c>')) }]),
    );
    expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('gives unreadable for a relationship target', () => {
    const parts = xlsxParts([{ name: 'Data', xml: worksheetXml(row(1, '<c r="A1"><v>1</v></c>')) }]).map((part) =>
      part.name === 'xl/_rels/workbook.xml.rels'
        ? {
            name: part.name,
            text: relationshipsXml([{ id: 'rId1', type: 'worksheet', target: 'worksheets/sheet&#x110000;1.xml' }]),
          }
        : part,
    );
    expect(importWorkbook(buildZip(parts), 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('control: a reference at the last code point U+10FFFF still decodes', () => {
    const rows = row(1, `<c r="A1"><v>1</v></c><c r="B1"><f>IF(A1="&#x10FFFF;",1,0)</f><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({ B1: 'IF(A1="\u{10FFFF}",1,0)' });
  });
});

describe('PR #26 review round 4, nit 6: one decode pass on a sheet name and a relationship target', () => {
  // The two parts of the package are swapped against their position, so a name or a target that the
  // metadata reader decodes twice is not found, and the sheet falls back to the wrong part. The master
  // holds a string with an address, which SheetJS shifts and the shifter does not.
  const shared =
    row(1, '<c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1&amp;"A1"</f><v>0</v></c>') +
    row(2, '<c r="B2"><f t="shared" si="0"/><v>0</v></c>');
  const other = row(1, '<c r="A1"><v>1</v></c><c r="B1"><v>5</v></c>');

  it('finds the part of a sheet named with &#38;amp;', () => {
    const parts = xlsxParts([
      { name: 'T&#38;amp;X', xml: worksheetXml(shared) },
      { name: 'Plain', xml: worksheetXml(other) },
    ]).map((part) =>
      part.name === 'xl/_rels/workbook.xml.rels'
        ? {
            name: part.name,
            text: relationshipsXml([
              { id: 'rId1', type: 'worksheet', target: 'worksheets/sheet2.xml' },
              { id: 'rId2', type: 'worksheet', target: 'worksheets/sheet1.xml' },
            ]),
          }
        : part.name === 'xl/worksheets/sheet1.xml'
          ? { ...part, text: worksheetXml(other) }
          : part.name === 'xl/worksheets/sheet2.xml'
            ? { ...part, text: worksheetXml(shared) }
            : part,
    );
    const outcome = importWorkbook(buildZip(parts), 'book.xlsx');
    expect(outcome.ok && outcome.model.sheets[0]?.name).toBe('T&amp;X');
    expect(formulasOf(outcome, 0)).toEqual({ B1: 'A1&"A1"', B2: 'A2&"A1"' });
  });

  it('finds the part named by a relationship target written with &#38;amp;', () => {
    const parts = xlsxParts([{ name: 'Data', xml: worksheetXml(other) }])
      .filter((part) => part.name !== 'xl/worksheets/sheet1.xml')
      .map((part) =>
        part.name === 'xl/_rels/workbook.xml.rels'
          ? {
              name: part.name,
              text: relationshipsXml([{ id: 'rId1', type: 'worksheet', target: 'worksheets/s&#38;amp;1.xml' }]),
            }
          : part,
      );
    parts.push({ name: 'xl/worksheets/s&amp;1.xml', text: worksheetXml(shared) });
    const outcome = importWorkbook(buildZip(parts), 'book.xlsx');
    expect(formulasOf(outcome, 0)).toEqual({ B1: 'A1&"A1"', B2: 'A2&"A1"' });
  });
});
