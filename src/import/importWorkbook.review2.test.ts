import { describe, expect, it } from 'vitest';
import { pivotTableFinding } from '../model/findings';
import { buildRawPackage, buildZip, type PackagePart } from '../testing/packageBuilder';
import { MAIN_NS, relationshipsXml, worksheetXml, xlsxParts } from '../testing/xlsxParts';
import { importWorkbook, type ImportOutcome } from './importWorkbook';
import { readContainerEntries, readWorkbook } from './sheetjsAdapter';
import { shiftFormula } from './shiftFormula';

// Tests for the review of pull request 26, round 2. Each name starts with the item of the review.
// The packages are built in memory from invented XML.

const UNREADABLE = { ok: false, rejection: { code: 'unreadable' } } as const;
const SHEET = 'xl/worksheets/sheet1.xml';

function cell(address: string, value: number): string {
  return `<c r="${address}"><v>${String(value)}</v></c>`;
}

function row(index: number, cells: string): string {
  return `<row r="${String(index)}">${cells}</row>`;
}

function oneSheet(rows: string): Uint8Array {
  return buildZip(xlsxParts([{ name: 'Data', xml: worksheetXml(rows) }]));
}

function cellsOf(outcome: ImportOutcome): { address: string; kind: string; text: string }[] {
  if (!outcome.ok) throw new Error(`rejected with ${outcome.rejection.code}`);
  const found = outcome.model.sheets[0];
  return (found?.cells ?? []).map((item) => ({
    address: item.address,
    kind: item.kind,
    text: item.kind === 'formula' ? item.formula : JSON.stringify(item.value),
  }));
}

function formulasOf(outcome: ImportOutcome): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of cellsOf(outcome)) if (item.kind === 'formula') result[item.address] = item.text;
  return result;
}

function constantAddresses(outcome: ImportOutcome): string[] {
  return cellsOf(outcome)
    .filter((item) => item.kind === 'constant')
    .map((item) => item.address);
}

function sheetOf(bytes: Uint8Array): Record<string, { f?: string; v?: unknown }> {
  const parsed = readWorkbook(bytes);
  if (!parsed.ok) throw new Error(`SheetJS gave ${parsed.code}`);
  return (parsed.workbook.Sheets['Data'] ?? {}) as Record<string, { f?: string; v?: unknown }>;
}

// A worksheet with a shared group B1:B3 (master text `A1*2`), in unprefixed or `x:` prefixed form.
// The followers have no text: either a self-closing element or an empty pair.
function sharedSheet(prefixed: boolean, follower: 'selfClosing' | 'emptyPair'): string {
  const p = prefixed ? 'x:' : '';
  const c = (address: string, inner: string): string => `<${p}c r="${address}">${inner}</${p}c>`;
  const v = (n: number): string => `<${p}v>${String(n)}</${p}v>`;
  const empty = (attributes: string): string =>
    follower === 'selfClosing' ? `<${p}f ${attributes}/>` : `<${p}f ${attributes}></${p}f>`;
  const r = (n: number, inner: string): string => `<${p}row r="${String(n)}">${inner}</${p}row>`;
  const rows =
    r(1, c('A1', v(1)) + c('B1', `<${p}f t="shared" ref="B1:B3" si="0">A1*2</${p}f>${v(2)}`)) +
    r(2, c('A2', v(2)) + c('B2', empty('t="shared" si="0"') + v(4))) +
    r(3, c('A3', v(3)) + c('B3', empty('t="shared" si="0"') + v(6)));
  return prefixed
    ? `<x:worksheet xmlns:x="${MAIN_NS}"><x:sheetData>${rows}</x:sheetData></x:worksheet>`
    : worksheetXml(rows);
}

describe('PR #26 review round 2, blocking 1: a shared follower SheetJS gave no formula is restored from the master', () => {
  it('pin: SheetJS 0.20.3 gives no formula for a prefixed self-closing follower (the claim)', () => {
    const sheet = sheetOf(buildZip(xlsxParts([{ name: 'Data', xml: sharedSheet(true, 'selfClosing') }])));
    expect(sheet['B1']?.f).toBe('A1*2');
    expect(sheet['B2']?.f).toBeUndefined();
  });

  for (const prefixed of [false, true]) {
    for (const follower of ['selfClosing', 'emptyPair'] as const) {
      it(`restores the followers (${prefixed ? 'prefixed' : 'unprefixed'}, ${follower}) and loads no constant for them`, () => {
        const outcome = importWorkbook(
          buildZip(xlsxParts([{ name: 'Data', xml: sharedSheet(prefixed, follower) }])),
          'book.xlsx',
        );
        expect(formulasOf(outcome)).toEqual({ B1: 'A1*2', B2: 'A2*2', B3: 'A3*2' });
        expect(constantAddresses(outcome)).toEqual(['A1', 'A2', 'A3']);
      });
    }
  }
});

describe('PR #26 review round 2, blocking 2: a 3D sheet range prefix is not a cell range', () => {
  it('shifts only the cell part after the exclamation mark', () => {
    expect(shiftFormula('SUM(Q1:Q4!B5)', 0, 1)).toBe('SUM(Q1:Q4!B6)');
    expect(shiftFormula('SUM(Jan:Dec!B5)', 0, 1)).toBe('SUM(Jan:Dec!B6)');
    expect(shiftFormula('SUM(Sheet1:Sheet3!A1:B2)', 0, 1)).toBe('SUM(Sheet1:Sheet3!A2:B3)');
    expect(shiftFormula('SUM(Q1:Q4!B5)', 1, 0)).toBe('SUM(Q1:Q4!C5)');
  });

  it('keeps a prefix that mixes a plain and a quoted sheet name, and a quoted whole prefix', () => {
    expect(shiftFormula("SUM(Q1:'Q 4'!B5)", 0, 1)).toBe("SUM(Q1:'Q 4'!B6)");
    expect(shiftFormula("SUM('Q 1':Q4!B5)", 0, 1)).toBe("SUM('Q 1':Q4!B6)");
    expect(shiftFormula("SUM('Q1:Q4'!B5)", 0, 1)).toBe("SUM('Q1:Q4'!B6)");
  });

  it('still shifts cells next to the prefix and a plain range that has no prefix', () => {
    expect(shiftFormula('Q1:Q4!B5+Q1', 0, 1)).toBe('Q1:Q4!B6+Q2');
    expect(shiftFormula('SUM(Q1:Q4)', 0, 1)).toBe('SUM(Q2:Q5)');
    expect(shiftFormula('Data!A1+Q1:Q4!B5', 0, 1)).toBe('Data!A2+Q1:Q4!B6');
  });

  it('keeps the prefix when a shared group is filled down through importWorkbook', () => {
    const rows =
      row(1, `<c r="B1"><f t="shared" ref="B1:B2" si="0">SUM(Q1:Q4!B5)</f><v>0</v></c>`) +
      row(2, `<c r="B2"><f t="shared" si="0"/><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'SUM(Q1:Q4!B5)',
      B2: 'SUM(Q1:Q4!B6)',
    });
  });
});

describe('PR #26 review round 2, blocking 3: a stored entry with a data descriptor and zero local sizes imports', () => {
  function streamed(descriptor: 'signed' | 'unsigned', descriptorBytes?: number): Uint8Array {
    const parts = xlsxParts([{ name: 'Data', xml: worksheetXml(row(1, cell('A1', 7))) }]);
    const overrides: Record<string, { method: 'stored'; descriptor: 'signed' | 'unsigned'; descriptorBytes?: number }> = {};
    for (const part of parts) {
      overrides[part.name] = {
        method: 'stored',
        descriptor,
        ...(descriptorBytes === undefined ? {} : { descriptorBytes }),
      };
    }
    return buildRawPackage(parts, overrides);
  }

  it('pin: readWorkbook gives unreadable for such an entry, where the same stored package without a descriptor reads A1 (observed; a thrown error and a dropped sheet are not told apart)', () => {
    // Observed: the claim "SheetJS reads the sheet and only the cell data is missing" is false.
    // The adapter returns unreadable. The descriptor variants differ from the control in the descriptor
    // flag, the local CRC and the local sizes (zero), not only the sizes, so this pin does not say which one matters.
    const parts = xlsxParts([{ name: 'Data', xml: worksheetXml(row(1, cell('A1', 7))) }]);
    const overrides: Record<string, { method: 'stored' }> = {};
    for (const part of parts) overrides[part.name] = { method: 'stored' };
    const control = readWorkbook(buildRawPackage(parts, overrides));
    expect(control.ok).toBe(true);
    if (!control.ok) return;
    const controlSheet = control.workbook.Sheets['Data'] as Record<string, { v?: unknown }> | undefined;
    expect(controlSheet?.['A1']?.v).toBe(7);
    expect(readWorkbook(streamed('signed'))).toEqual({ ok: false, code: 'unreadable' });
    expect(readWorkbook(streamed('unsigned'))).toEqual({ ok: false, code: 'unreadable' });
  });

  it('imports the package, signed or unsigned descriptor, with the constant read', () => {
    for (const descriptor of ['signed', 'unsigned'] as const) {
      const outcome = importWorkbook(streamed(descriptor), 'book.xlsx');
      expect(cellsOf(outcome)).toEqual([{ address: 'A1', kind: 'constant', text: JSON.stringify({ type: 'number', value: 7 }) }]);
    }
  });

  it('gives unreadable when the descriptor of a stored entry disagrees with the directory', () => {
    expect(importWorkbook(streamed('signed', 5), 'book.xlsx')).toEqual(UNREADABLE);
    expect(importWorkbook(streamed('unsigned', 5), 'book.xlsx')).toEqual(UNREADABLE);
  });
});

describe('PR #26 review round 2, blocking 4: a damaged CRC field is unreadable through importWorkbook', () => {
  const parts = xlsxParts([{ name: 'Data', xml: worksheetXml(row(1, cell('A1', 7))) }]);

  it('a damaged local header CRC (no descriptor) gives unreadable', () => {
    for (const method of ['stored', 'deflated'] as const) {
      const bytes = buildRawPackage(parts, { [SHEET]: { method, localCrc32: 0x01020304 } });
      expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
    }
  });

  it('a damaged descriptor CRC gives unreadable', () => {
    for (const descriptor of ['signed', 'unsigned'] as const) {
      const bytes = buildRawPackage(parts, { [SHEET]: { method: 'deflated', descriptor, descriptorCrc32: 0x01020304 } });
      expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
    }
  });

  it('control: the same packages with their own CRC fields import', () => {
    expect(importWorkbook(buildRawPackage(parts, { [SHEET]: { method: 'deflated' } }), 'book.xlsx').ok).toBe(true);
    expect(
      importWorkbook(buildRawPackage(parts, { [SHEET]: { method: 'deflated', descriptor: 'signed' } }), 'book.xlsx').ok,
    ).toBe(true);
  });
});

describe('PR #26 review round 2, should fix 5: formula text decoding', () => {
  const EMOJI = '\u{1F600}';

  it('pin: SheetJS 0.20.3 keeps the formula but decodes a numeric reference above U+FFFF to U+F600 (the claim)', () => {
    const rows = row(1, `<c r="A1"><f>IF(B1="&#x1F600;",1,0)</f><v>0</v></c>`);
    const formula = sheetOf(oneSheet(rows))['A1']?.f;
    expect(formula).toBeDefined();
    expect(formula).toBe('IF(B1="\uF600",1,0)');
    expect(formula).not.toBe(`IF(B1="${EMOJI}",1,0)`);
  });

  it('pin: SheetJS 0.20.3 turns CR CR LF into fewer line breaks than the text holds (the claim)', () => {
    const rows = row(1, `<c r="A1"><f>SUM(1,&#13;&#13;&#10;2)</f><v>0</v></c>`);
    expect(sheetOf(oneSheet(rows))['A1']?.f).not.toBe('SUM(1,\r\r\n2)');
  });

  it('decodes hexadecimal and decimal references above U+FFFF in an ordinary formula', () => {
    const rows = row(
      1,
      `<c r="A1"><f>IF(B1="&#x1F600;",1,0)</f><v>0</v></c><c r="C1"><f>IF(B1="&#128512;",1,0)</f><v>0</v></c>`,
    );
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      A1: `IF(B1="${EMOJI}",1,0)`,
      C1: `IF(B1="${EMOJI}",1,0)`,
    });
  });

  it('keeps the emoji in a shared master and its followers', () => {
    const rows =
      row(1, `<c r="B1"><f t="shared" ref="B1:B2" si="0">IF(A1="&#x1F600;",1,0)</f><v>0</v></c>`) +
      row(2, `<c r="B2"><f t="shared" si="0"/><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: `IF(A1="${EMOJI}",1,0)`,
      B2: `IF(A2="${EMOJI}",1,0)`,
    });
  });

  it('reads CR CR LF as two line breaks, from character references and from raw characters', () => {
    const rows = row(
      1,
      `<c r="A1"><f>SUM(1,&#13;&#13;&#10;2)</f><v>0</v></c><c r="B1"><f>SUM(1,\r\r\n2)</f><v>0</v></c>`,
    );
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      A1: 'SUM(1,\n\n2)',
      B1: 'SUM(1,\n\n2)',
    });
  });

  it('reads CR CR LF as two line breaks in a shared group', () => {
    const rows =
      row(1, `<c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">SUM(A1,&#13;&#13;&#10;2)</f><v>0</v></c>`) +
      row(2, `<c r="B2"><f t="shared" si="0"/><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'SUM(A1,\n\n2)',
      B2: 'SUM(A2,\n\n2)',
    });
  });
});

describe('PR #26 review round 2, should fix 6: only the first shared formula with text and ref is the master', () => {
  const master = `<c r="B1"><f t="shared" ref="B1:B4" si="0">A1*2</f><v>0</v></c>`;

  it('a follower with its own text and no ref keeps the master for the rest of its group', () => {
    const rows =
      row(1, master) +
      row(2, `<c r="B2"><f t="shared" si="0">A9*9</f><v>0</v></c>`) +
      row(3, `<c r="B3"><f t="shared" si="0"/><v>0</v></c>`) +
      row(4, `<c r="B4"><f t="shared" si="0"/><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'A1*2',
      B2: 'A2*2',
      B3: 'A3*2',
      B4: 'A4*2',
    });
  });

  it('a later element with text and a ref does not become a master either', () => {
    const rows =
      row(1, master) +
      row(2, `<c r="B2"><f t="shared" ref="B2:B4" si="0">A9*9</f><v>0</v></c>`) +
      row(3, `<c r="B3"><f t="shared" si="0"/><v>0</v></c>`);
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'A1*2',
      B2: 'A2*2',
      B3: 'A3*2',
    });
  });
});

describe('PR #26 review round 2, should fix 8: a UTF-16 worksheet is read by its byte-order mark', () => {
  const rows =
    row(1, `<c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1*2</f><v>0</v></c>`) +
    row(2, `<c r="B2"><f t="shared" si="0"/><v>0</v></c>`) +
    row(5, `<c r="D5"><f t="dataTable" ref="D5:D6" dt2D="0" dtr="0" r1="A1"/><v>1</v></c>`) +
    row(6, `<c r="D6"><v>2</v></c>`);
  const text = `<?xml version="1.0" encoding="UTF-16"?>${worksheetXml(rows)}`;

  function utf16(value: string, order: 'le' | 'be'): Uint8Array {
    const out = new Uint8Array(2 + value.length * 2);
    out.set(order === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]);
    for (let i = 0; i < value.length; i += 1) {
      const unit = value.charCodeAt(i);
      const low = unit & 0xff;
      const high = unit >>> 8;
      out.set(order === 'le' ? [low, high] : [high, low], 2 + i * 2);
    }
    return out;
  }

  function book(order: 'le' | 'be'): Uint8Array {
    const parts: PackagePart[] = xlsxParts([{ name: 'Data', xml: '' }]).map((part) =>
      part.name === SHEET ? { name: part.name, text: '', bytes: utf16(text, order) } : part,
    );
    return buildZip(parts);
  }

  for (const order of ['le', 'be'] as const) {
    it(`readText decodes a UTF-16 ${order.toUpperCase()} part`, () => {
      const entries = readContainerEntries(book(order));
      expect(entries?.readText(SHEET)).toBe(text);
    });

    it(`restores the shared formula and the data table of a UTF-16 ${order.toUpperCase()} worksheet`, () => {
      expect(formulasOf(importWorkbook(book(order), 'book.xlsx'))).toEqual({
        B1: 'A1*2',
        B2: 'A2*2',
        D5: 'TABLE(,A1)',
        D6: 'TABLE(,A1)',
      });
    });
  }
});

describe('PR #26 review round 2, should fix 9: no repeated scans, same results', () => {
  it('maps two pivot tables to the sheets whose relationships name them', () => {
    const rels = (target: string): string =>
      relationshipsXml([{ id: 'rId1', type: 'pivotTable', target }]);
    const parts = xlsxParts(
      [
        { name: 'Data', xml: worksheetXml(row(1, cell('A1', 1))) },
        { name: 'Other', xml: worksheetXml(row(1, cell('A1', 1))) },
      ],
      {
        extra: [
          { name: 'xl/pivotTables/pivotTable1.xml', text: '<pivotTableDefinition/>' },
          { name: 'xl/pivotTables/pivotTable2.xml', text: '<pivotTableDefinition/>' },
          { name: 'xl/worksheets/_rels/sheet2.xml.rels', text: rels('../pivotTables/pivotTable1.xml') },
          { name: 'xl/worksheets/_rels/sheet1.xml.rels', text: rels('../pivotTables/pivotTable2.xml') },
        ],
      },
    );
    const outcome = importWorkbook(buildZip(parts), 'book.xlsx');
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.notices).toEqual([pivotTableFinding('Other'), pivotTableFinding('Data')]);
  });

  it('imports a workbook of many sheets, each with a shared group', () => {
    const sheets = Array.from({ length: 60 }, (_unused, index) => ({
      name: `S${String(index + 1)}`,
      xml: worksheetXml(
        row(1, `<c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1+1</f><v>0</v></c>`) +
          row(2, `<c r="B2"><f t="shared" si="0"/><v>0</v></c>`),
      ),
    }));
    const outcome = importWorkbook(buildZip(xlsxParts(sheets)), 'book.xlsx');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.model.sheets).toHaveLength(60);
    for (const sheet of outcome.model.sheets) {
      expect(sheet.cells.filter((item) => item.kind === 'formula').map((item) => (item.kind === 'formula' ? item.formula : ''))).toEqual([
        'A1+1',
        'A2+1',
      ]);
    }
  });
});

describe('PR #26 review round 2, nit 12: a two-variable data table with only r1', () => {
  function table(attributes: string): Uint8Array {
    return oneSheet(
      row(5, `<c r="B5"><f t="dataTable" ref="B5:B6" ${attributes}/><v>1</v></c>`) + row(6, cell('B6', 2)),
    );
  }

  it('gives unreadable when del2 is false or absent', () => {
    expect(importWorkbook(table('dt2D="1" dtr="1" r1="A1"'), 'book.xlsx')).toEqual(UNREADABLE);
    expect(importWorkbook(table('dt2D="1" dtr="1" r1="A1" del2="0"'), 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('gives #REF! for the second input when del2 is true', () => {
    expect(formulasOf(importWorkbook(table('dt2D="1" dtr="1" r1="A1" del2="1"'), 'book.xlsx'))).toEqual({
      B5: 'TABLE(A1,#REF!)',
      B6: 'TABLE(A1,#REF!)',
    });
  });
});
