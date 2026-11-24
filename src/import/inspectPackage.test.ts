import { describe, expect, it } from 'vitest';
import { externalLinkFinding, macrosFinding, pivotTableFinding } from '../model/findings';
import { inspectPackage } from './inspectPackage';

function reader(parts: Record<string, string>): (name: string) => string | undefined {
  return (name) => parts[name];
}

const WORKBOOK_XML =
  '<workbook xmlns:r="x"><sheets>' +
  '<sheet name="Data" sheetId="1" r:id="rId1"/>' +
  '<sheet name="Sales &amp; Co" sheetId="2" r:id="rId2"/>' +
  '</sheets>' +
  '<externalReferences><externalReference r:id="rId7"/><externalReference r:id="rId8"/></externalReferences>' +
  '</workbook>';
const WORKBOOK_RELS =
  '<Relationships>' +
  '<Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Type="t" Target="/xl/worksheets/sheet2.xml"/>' +
  '<Relationship Id="rId7" Type="t" Target="externalLinks/externalLink1.xml"/>' +
  '<Relationship Id="rId8" Type="t" Target="externalLinks/externalLink2.xml"/>' +
  '</Relationships>';
const SHEET2_RELS =
  '<Relationships><Relationship Id="rId1" Type="t" Target="../pivotTables/pivotTable1.xml"/></Relationships>';

describe('inspectPackage', () => {
  it('gives no notice for a package with no features', () => {
    const result = inspectPackage(['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'], reader({}));
    expect(result).toEqual({ notices: [], externalLinks: [] });
  });

  it('gives a macros notice for xl/vbaProject.bin', () => {
    expect(inspectPackage(['xl/vbaProject.bin'], reader({})).notices).toEqual([macrosFinding()]);
  });

  it('gives one macros notice for macro sheets', () => {
    const result = inspectPackage(['xl/macrosheets/sheet1.xml', 'xl/macrosheets/sheet2.xml'], reader({}));
    expect(result.notices).toEqual([macrosFinding()]);
  });

  it('names the sheet of a pivot table through the sheet and workbook rels', () => {
    const result = inspectPackage(
      ['xl/pivotTables/pivotTable1.xml', 'xl/worksheets/_rels/sheet2.xml.rels'],
      reader({
        'xl/workbook.xml': WORKBOOK_XML,
        'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
        'xl/worksheets/_rels/sheet2.xml.rels': SHEET2_RELS,
      }),
    );
    expect(result.notices).toEqual([pivotTableFinding('Sales & Co')]);
    expect(result.notices[0]?.message).toBe(
      'Sheet "Sales & Co" has a pivot table. Coldspot does not test pivot tables.',
    );
  });

  it('says "a sheet" when the pivot table sheet cannot be mapped', () => {
    const result = inspectPackage(['xl/pivotTables/pivotTable1.xml'], reader({}));
    expect(result.notices).toEqual([pivotTableFinding()]);
    expect(result.notices[0]?.message).toBe(
      'A sheet in this file has a pivot table. Coldspot does not test pivot tables.',
    );
    expect(result.notices[0]).not.toHaveProperty('sheet');
  });

  it('gives one notice per pivot table, mapped or not', () => {
    const result = inspectPackage(
      ['xl/pivotTables/pivotTable1.xml', 'xl/pivotTables/pivotTable2.xml', 'xl/worksheets/_rels/sheet1.xml.rels'],
      reader({
        'xl/workbook.xml': WORKBOOK_XML,
        'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
        'xl/worksheets/_rels/sheet1.xml.rels':
          '<Relationships><Relationship Id="rId1" Target="../pivotTables/pivotTable2.xml"/></Relationships>',
      }),
    );
    expect(result.notices).toEqual([pivotTableFinding(), pivotTableFinding('Data')]);
  });

  it('does not treat pivot table rels files as pivot tables', () => {
    const result = inspectPackage(['xl/pivotTables/_rels/pivotTable1.xml.rels'], reader({}));
    expect(result.notices).toEqual([]);
  });

  it('gives one link notice and the file names in externalReference order', () => {
    const result = inspectPackage(
      ['xl/externalLinks/externalLink1.xml', 'xl/externalLinks/externalLink2.xml'],
      reader({
        'xl/workbook.xml': WORKBOOK_XML,
        'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
        'xl/externalLinks/_rels/externalLink1.xml.rels':
          '<Relationships><Relationship Id="rId1" Type="t" Target="Budget.xlsx" TargetMode="External"/></Relationships>',
        'xl/externalLinks/_rels/externalLink2.xml.rels':
          '<Relationships><Relationship Id="rId1" Target="file:///C:\\x\\Other%20File.xlsx"/></Relationships>',
      }),
    );
    expect(result.notices).toEqual([externalLinkFinding()]);
    expect(result.externalLinks).toEqual([
      { index: 1, file: 'Budget.xlsx' },
      { index: 2, file: 'Other File.xlsx' },
    ]);
  });

  it('orders links by externalReference, not by part number', () => {
    const workbook =
      '<workbook xmlns:r="x"><externalReferences><externalReference r:id="rId1"/><externalReference r:id="rId2"/></externalReferences></workbook>';
    const rels =
      '<Relationships><Relationship Id="rId1" Target="externalLinks/externalLink2.xml"/>' +
      '<Relationship Id="rId2" Target="externalLinks/externalLink1.xml"/></Relationships>';
    const result = inspectPackage(
      ['xl/externalLinks/externalLink1.xml', 'xl/externalLinks/externalLink2.xml'],
      reader({
        'xl/workbook.xml': workbook,
        'xl/_rels/workbook.xml.rels': rels,
        'xl/externalLinks/_rels/externalLink1.xml.rels': '<Relationships><Relationship Id="a" Target="One.xlsx"/></Relationships>',
        'xl/externalLinks/_rels/externalLink2.xml.rels': '<Relationships><Relationship Id="a" Target="Two.xlsx"/></Relationships>',
      }),
    );
    expect(result.externalLinks).toEqual([
      { index: 1, file: 'Two.xlsx' },
      { index: 2, file: 'One.xlsx' },
    ]);
  });

  it('keeps a link with an unreadable target as an unknown file', () => {
    const result = inspectPackage(
      ['xl/externalLinks/externalLink1.xml'],
      reader({
        'xl/workbook.xml': WORKBOOK_XML,
        'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
      }),
    );
    expect(result.notices).toEqual([externalLinkFinding()]);
    expect(result.externalLinks).toEqual([
      { index: 1, file: null },
      { index: 2, file: null },
    ]);
  });

  it('gives all three notices together, macros first, then pivots, then links', () => {
    const result = inspectPackage(
      ['xl/externalLinks/externalLink1.xml', 'xl/pivotTables/pivotTable1.xml', 'xl/vbaProject.bin'],
      reader({}),
    );
    expect(result.notices).toEqual([macrosFinding(), pivotTableFinding(), externalLinkFinding()]);
  });
});

describe('PR #26 review round 1, blocking 4: elements with any namespace prefix', () => {
  const PREFIXED_WORKBOOK =
    '<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets>' +
    '<x:sheet name="Pivot1" sheetId="1" r:id="rId1"/>' +
    '<x:sheet name="Pivot2" sheetId="2" r:id="rId2"/>' +
    '</x:sheets><x:externalReferences><x:externalReference r:id="rId7"/></x:externalReferences></x:workbook>';
  const PREFIXED_RELS =
    '<rel:Relationships xmlns:rel="p">' +
    '<rel:Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/>' +
    '<rel:Relationship Id="rId2" Type="t" Target="worksheets/sheet2.xml"/>' +
    '<rel:Relationship Id="rId7" Type="t" Target="externalLinks/externalLink1.xml"/>' +
    '</rel:Relationships>';

  it('names the sheets of two pivot tables from prefixed sheet and Relationship elements', () => {
    const result = inspectPackage(
      [
        'xl/pivotTables/pivotTable1.xml',
        'xl/pivotTables/pivotTable2.xml',
        'xl/worksheets/_rels/sheet1.xml.rels',
        'xl/worksheets/_rels/sheet2.xml.rels',
      ],
      reader({
        'xl/workbook.xml': PREFIXED_WORKBOOK,
        'xl/_rels/workbook.xml.rels': PREFIXED_RELS,
        'xl/worksheets/_rels/sheet1.xml.rels':
          '<rel:Relationships xmlns:rel="p"><rel:Relationship Id="rId1" Target="../pivotTables/pivotTable1.xml"/></rel:Relationships>',
        'xl/worksheets/_rels/sheet2.xml.rels':
          '<Relationships><Relationship Id="rId1" Target="../pivotTables/pivotTable2.xml"/></Relationships>',
      }),
    );
    expect(result.notices).toEqual([pivotTableFinding('Pivot1'), pivotTableFinding('Pivot2')]);
  });

  it('reads a prefixed externalReference, externalBook and rels file', () => {
    const result = inspectPackage(
      ['xl/externalLinks/externalLink1.xml'],
      reader({
        'xl/workbook.xml': PREFIXED_WORKBOOK,
        'xl/_rels/workbook.xml.rels': PREFIXED_RELS,
        'xl/externalLinks/externalLink1.xml':
          '<x:externalLink xmlns:x="m" xmlns:r="r"><x:externalBook r:id="rId3"/></x:externalLink>',
        'xl/externalLinks/_rels/externalLink1.xml.rels':
          '<rel:Relationships xmlns:rel="p"><rel:Relationship Id="rId9" Target="Wrong.xlsx"/>' +
          '<rel:Relationship Id="rId3" Target="Right.xlsx"/></rel:Relationships>',
      }),
    );
    expect(result.externalLinks).toEqual([{ index: 1, file: 'Right.xlsx' }]);
  });

  it('does not take an element whose name only starts with the same letters', () => {
    const result = inspectPackage(
      ['xl/pivotTables/pivotTable1.xml'],
      reader({
        'xl/workbook.xml': '<x:workbook xmlns:r="r"><x:sheetPr name="Wrong" r:id="rId1"/></x:workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/worksheets/_rels/sheet1.xml.rels':
          '<Relationships><Relationship Id="rId1" Target="../pivotTables/pivotTable1.xml"/></Relationships>',
      }),
    );
    expect(result.notices).toEqual([pivotTableFinding()]);
  });
});

describe('PR #26 review round 1, should fix 10: the link file comes from the relationship the book names', () => {
  const WORKBOOK =
    '<workbook xmlns:r="x"><externalReferences><externalReference r:id="rId1"/></externalReferences></workbook>';
  const WORKBOOK_RELS =
    '<Relationships><Relationship Id="rId1" Target="externalLinks/externalLink1.xml"/></Relationships>';
  const BOOK = '<externalLink xmlns:r="x"><externalBook r:id="rId2"/></externalLink>';

  function files(rels: string, link: string | undefined): (name: string) => string | undefined {
    return reader({
      'xl/workbook.xml': WORKBOOK,
      'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
      ...(link === undefined ? {} : { 'xl/externalLinks/externalLink1.xml': link }),
      'xl/externalLinks/_rels/externalLink1.xml.rels': rels,
    });
  }

  it('uses the relationship whose Id equals the externalBook id, in either order and with different base names', () => {
    const one = '<Relationship Id="rId1" Target="Decoy.xlsx"/>';
    const two = '<Relationship Id="rId2" Target="Real.xlsx"/>';
    for (const body of [one + two, two + one]) {
      const result = inspectPackage(
        ['xl/externalLinks/externalLink1.xml'],
        files(`<Relationships>${body}</Relationships>`, BOOK),
      );
      expect(result.externalLinks).toEqual([{ index: 1, file: 'Real.xlsx' }]);
    }
  });

  it('gives an unknown file when the book names an id the rels file does not have', () => {
    const result = inspectPackage(
      ['xl/externalLinks/externalLink1.xml'],
      files('<Relationships><Relationship Id="rId1" Target="Decoy.xlsx"/></Relationships>', BOOK),
    );
    expect(result.externalLinks).toEqual([{ index: 1, file: null }]);
  });

  it('gives an unknown file, not a guess, when there is no book id and several relationships', () => {
    const rels =
      '<Relationships><Relationship Id="rId1" Target="A.xlsx"/><Relationship Id="rId2" Target="B.xlsx"/></Relationships>';
    expect(inspectPackage(['xl/externalLinks/externalLink1.xml'], files(rels, undefined)).externalLinks).toEqual([
      { index: 1, file: null },
    ]);
  });
});
