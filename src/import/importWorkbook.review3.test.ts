import { describe, expect, it } from 'vitest';
import { buildZip } from '../testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../testing/xlsxParts';
import { importWorkbook, type ImportOutcome } from './importWorkbook';
import { readWorkbook } from './sheetjsAdapter';
import { shiftFormula } from './shiftFormula';

// Tests for the review of pull request 26, round 3. Each name starts with the item of the review.
// The packages are built in memory from invented XML.

const EMOJI = '\u{1F600}';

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

function formulasOf(outcome: ImportOutcome): Record<string, string> {
  if (!outcome.ok) throw new Error(`rejected with ${outcome.rejection.code}`);
  const result: Record<string, string> = {};
  for (const item of outcome.model.sheets[0]?.cells ?? []) if (item.kind === 'formula') result[item.address] = item.formula;
  return result;
}

function sheetOf(bytes: Uint8Array): Record<string, { f?: string }> {
  const parsed = readWorkbook(bytes);
  if (!parsed.ok) throw new Error(`SheetJS gave ${parsed.code}`);
  return (parsed.workbook.Sheets['Data'] ?? {}) as Record<string, { f?: string }>;
}

function sharedGroup(masterText: string): string {
  return (
    row(1, `<c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">${masterText}</f><v>0</v></c>`) +
    row(2, `<c r="B2"><f t="shared" si="0"/><v>0</v></c>`)
  );
}

describe('PR #26 review round 3, blocking 1: a sheet-qualified range endpoint is a cell', () => {
  it('shifts both endpoints of a range that names its sheet twice', () => {
    expect(shiftFormula('SUM(Data!A1:Data!B5)', 0, 1)).toBe('SUM(Data!A2:Data!B6)');
    expect(shiftFormula('SUM(Data!A1:Data!B5)', 1, 0)).toBe('SUM(Data!B1:Data!C5)');
    expect(shiftFormula("SUM('My Data'!A1:'My Data'!B5)", 0, 1)).toBe("SUM('My Data'!A2:'My Data'!B6)");
    expect(shiftFormula("SUM('My Data'!$A1:'My Data'!B$5)", 1, 1)).toBe("SUM('My Data'!$A2:'My Data'!C$5)");
  });

  it('shifts whole-column and whole-row ranges whose ends name the sheet', () => {
    expect(shiftFormula('SUM(Abc!A:Abc!B)', 1, 0)).toBe('SUM(Abc!B:Abc!C)');
    expect(shiftFormula('SUM(Abc!1:Abc!5)', 0, 1)).toBe('SUM(Abc!2:Abc!6)');
    expect(shiftFormula("SUM('My Data'!A:'My Data'!B)", 1, 0)).toBe("SUM('My Data'!B:'My Data'!C)");
  });

  it('keeps the round 2 3D prefixes, shifting only what follows the exclamation mark', () => {
    expect(shiftFormula('SUM(Q1:Q4!B5)', 0, 1)).toBe('SUM(Q1:Q4!B6)');
    expect(shiftFormula('SUM(Jan:Dec!B5)', 0, 1)).toBe('SUM(Jan:Dec!B6)');
    expect(shiftFormula('SUM(Sheet1:Sheet3!A1:B2)', 0, 1)).toBe('SUM(Sheet1:Sheet3!A2:B3)');
    expect(shiftFormula("SUM('Q 1':Q4!B5)", 0, 1)).toBe("SUM('Q 1':Q4!B6)");
    expect(shiftFormula("SUM('Q1:Q4'!B5)", 0, 1)).toBe("SUM('Q1:Q4'!B6)");
  });

  it('fills both families down through importWorkbook', () => {
    const rows = (text: string): string => sharedGroup(text);
    expect(formulasOf(importWorkbook(oneSheet(rows('SUM(Data!A1:Data!B5)')), 'book.xlsx'))).toEqual({
      B1: 'SUM(Data!A1:Data!B5)',
      B2: 'SUM(Data!A2:Data!B6)',
    });
    expect(formulasOf(importWorkbook(oneSheet(rows("SUM('My Data'!A1:'My Data'!B5)")), 'book.xlsx'))).toEqual({
      B1: "SUM('My Data'!A1:'My Data'!B5)",
      B2: "SUM('My Data'!A2:'My Data'!B6)",
    });
    expect(formulasOf(importWorkbook(oneSheet(rows('SUM(Q1:Q4!B5)')), 'book.xlsx'))).toEqual({
      B1: 'SUM(Q1:Q4!B5)',
      B2: 'SUM(Q1:Q4!B6)',
    });
    expect(formulasOf(importWorkbook(oneSheet(rows('SUM(Sheet1:Sheet3!A1:B2)')), 'book.xlsx'))).toEqual({
      B1: 'SUM(Sheet1:Sheet3!A1:B2)',
      B2: 'SUM(Sheet1:Sheet3!A2:B3)',
    });
  });
});

describe('PR #26 review round 3, blocking 2: a master and its followers hold the same decoded text', () => {
  const ordinary = (text: string): Uint8Array => oneSheet(row(1, `<c r="A1"><v>1</v></c><c r="B1"><f>${text}</f><v>0</v></c>`));

  it('pin: SheetJS 0.20.3 decodes an underscore escape in a shared master, and _x005F_ gives one underscore (the claim)', () => {
    const sheet = sheetOf(oneSheet(sharedGroup('SUBSTITUTE(A1,"_x000D_","")')));
    expect(sheet['B1']?.f).toBe('SUBSTITUTE(A1,"\r","")');
    expect(sheetOf(oneSheet(sharedGroup('SUBSTITUTE(A1,"_x005F_x000D_","")')))['B1']?.f).toBe('SUBSTITUTE(A1,"_x000D_","")');
  });

  it('decodes an underscore escape the same way in a shared master and its follower', () => {
    expect(formulasOf(importWorkbook(oneSheet(sharedGroup('SUBSTITUTE(A1,&quot;_x000D_&quot;,&quot;&quot;)')), 'book.xlsx'))).toEqual({
      B1: 'SUBSTITUTE(A1,"\n","")',
      B2: 'SUBSTITUTE(A2,"\n","")',
    });
  });

  it('reads _x005F_ as a literal underscore in a shared master and its follower, without a second decode', () => {
    expect(formulasOf(importWorkbook(oneSheet(sharedGroup('SUBSTITUTE(A1,"_x005F_x000D_","")')), 'book.xlsx'))).toEqual({
      B1: 'SUBSTITUTE(A1,"_x000D_","")',
      B2: 'SUBSTITUTE(A2,"_x000D_","")',
    });
  });

  it('keeps the underscore escape decoded in an ordinary formula that also holds a character reference', () => {
    expect(formulasOf(importWorkbook(ordinary('IF(A1="&#x1F600;_x000D_",1,0)'), 'book.xlsx'))).toEqual({
      B1: `IF(A1="${EMOJI}\n",1,0)`,
    });
  });
});

describe('PR #26 review round 3, should fix 3: XML is decoded in one pass, and CDATA is literal', () => {
  const ordinary = (text: string): Uint8Array => oneSheet(row(1, `<c r="A1"><v>1</v></c><c r="B1"><f>${text}</f><v>0</v></c>`));

  it('reads &#38;amp; as the literal text &amp;', () => {
    expect(formulasOf(importWorkbook(ordinary('A1&amp;"&#38;amp;"'), 'book.xlsx'))).toEqual({ B1: 'A1&"&amp;"' });
    expect(formulasOf(importWorkbook(oneSheet(sharedGroup('A1&amp;"&#38;amp;"')), 'book.xlsx'))).toEqual({
      B1: 'A1&"&amp;"',
      B2: 'A2&"&amp;"',
    });
  });

  it('keeps CDATA content literally, without delimiters and without decoding references inside it', () => {
    expect(formulasOf(importWorkbook(ordinary('<![CDATA[A1&"&#13;"]]>'), 'book.xlsx'))).toEqual({ B1: 'A1&"&#13;"' });
    expect(formulasOf(importWorkbook(oneSheet(sharedGroup('<![CDATA[A1&"&#13;_x000D_"]]>')), 'book.xlsx'))).toEqual({
      B1: 'A1&"&#13;_x000D_"',
      B2: 'A2&"&#13;_x000D_"',
    });
  });

  it('decodes the text outside CDATA next to it', () => {
    expect(formulasOf(importWorkbook(ordinary('<![CDATA[A1&"&#38;"]]>&amp;"&#x1F600;"'), 'book.xlsx'))).toEqual({
      B1: `A1&"&#38;"&"${EMOJI}"`,
    });
  });
});

describe('PR #26 review round 3, nit 6: a text-bearing shared element with no ref before the master is not the master', () => {
  it('the first element with text and a ref is the master, and the earlier one keeps its own text', () => {
    const rows =
      row(1, `<c r="B1"><f t="shared" si="0">A9*9</f><v>0</v></c>`) +
      row(2, `<c r="B2"><f t="shared" ref="B2:B4" si="0">A2*2</f><v>0</v></c>`) +
      row(3, `<c r="B3"><f t="shared" si="0"/><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'A9*9',
      B2: 'A2*2',
      B3: 'A3*2',
    });
  });
});
