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
