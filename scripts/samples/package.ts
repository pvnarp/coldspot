// Builds an .xlsx package as raw XML in a zip written with Node built-ins. Nothing here reads the
// clock or the machine, so the same fixture gives the same bytes on every run.
import { crc32 } from 'node:zlib';
import type { CachedValue, CellFixture, SheetFixture, WorkbookFixture } from './fixtures';

export const TITLE = 'Invented test material';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const FIXED_ISO_DATE = '2026-11-01T00:00:00Z';
// MS-DOS time 00:00:00 and date 1980-01-01, the zip epoch, for every entry.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

const encoder = new TextEncoder();

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function relationships(items: { id: string; type: string; target: string; external?: boolean }[]): string {
  const body = items
    .map(
      (r) =>
        `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"` +
        `${r.external === true ? ' TargetMode="External"' : ''}/>`,
    )
    .join('');
  return `${XML_DECLARATION}<Relationships xmlns="${NS_PKG_REL}">${body}</Relationships>`;
}

// Column letters to a 1-based index, and a "B12" reference to [row, column].
function splitRef(ref: string): { row: number; col: number } {
  const match = /^([A-Z]+)([0-9]+)$/.exec(ref);
  if (match === null) throw new Error(`Bad cell reference in a fixture: ${ref}`);
  let col = 0;
  for (const letter of match[1] ?? '') col = col * 26 + (letter.charCodeAt(0) - 64);
  return { row: Number(match[2]), col };
}

function cachedXml(cached: CachedValue): { type: string; v: string } {
  if (typeof cached === 'number') return { type: '', v: String(cached) };
  if (typeof cached === 'boolean') return { type: ' t="b"', v: cached ? '1' : '0' };
  if (typeof cached === 'string') return { type: ' t="str"', v: escapeXml(cached) };
  return { type: ' t="e"', v: escapeXml(cached.error) };
}

function cellXml(cell: CellFixture): string {
  if (cell.kind === 'text') {
    return `<c r="${cell.ref}" t="inlineStr"><is><t>${escapeXml(cell.text)}</t></is></c>`;
  }
  if (cell.kind === 'number') return `<c r="${cell.ref}"><v>${cell.value}</v></c>`;
  const attrs =
    cell.arrayRef !== undefined
      ? ` t="array" ref="${cell.arrayRef}"`
      : cell.shared === undefined
        ? ''
        : ` t="shared"${cell.shared.ref === undefined ? '' : ` ref="${cell.shared.ref}"`} si="${cell.shared.si}"`;
  const isSharedDependent = cell.shared !== undefined && cell.shared.ref === undefined;
  const fXml = isSharedDependent ? `<f${attrs}/>` : `<f${attrs}>${escapeXml(cell.formula)}</f>`;
  if (cell.cached === null) return `<c r="${cell.ref}">${fXml}</c>`;
  const { type, v } = cachedXml(cell.cached);
  return `<c r="${cell.ref}"${type}>${fXml}<v>${v}</v></c>`;
}

export function sheetXml(sheet: SheetFixture): string {
  const sorted = [...sheet.cells].sort((a, b) => {
    const x = splitRef(a.ref);
    const y = splitRef(b.ref);
    return x.row - y.row || x.col - y.col;
  });
  const rows = new Map<number, string[]>();
  for (const cell of sorted) {
    const row = splitRef(cell.ref).row;
    const list = rows.get(row) ?? [];
    list.push(cellXml(cell));
    rows.set(row, list);
  }
  const body = [...rows.entries()].map(([row, cells]) => `<row r="${row}">${cells.join('')}</row>`).join('');
  const refs = sorted.map((c) => splitRef(c.ref));
  const maxRow = Math.max(...refs.map((r) => r.row));
  const maxCol = Math.max(...refs.map((r) => r.col));
  let letters = '';
  for (let n = maxCol; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return (
    `${XML_DECLARATION}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<dimension ref="A1:${letters}${maxRow}"/><sheetData>${body}</sheetData></worksheet>`
  );
}

const STYLES_XML =
  `${XML_DECLARATION}<styleSheet xmlns="${NS_MAIN}">` +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

const MACRO_PLACEHOLDER =
  'Invented test material. This is a placeholder for a macro part. It is not a VBA project and holds no code.';

function externalLinkXml(link: WorkbookFixture['externalLinks'][number]): string {
  const names = link.sheetNames.map((n) => `<sheetName val="${escapeXml(n)}"/>`).join('');
  const sheetData = link.sheetNames
    .map((_, index) => {
      const cells = link.cells.filter((c) => c.sheet === index);
      const rows = new Map<number, string[]>();
      for (const c of cells) {
        const row = splitRef(c.ref).row;
        const list = rows.get(row) ?? [];
        list.push(`<cell r="${c.ref}"><v>${c.value}</v></cell>`);
        rows.set(row, list);
      }
      const body = [...rows.entries()].map(([r, list]) => `<row r="${r}">${list.join('')}</row>`).join('');
      return `<sheetData sheetId="${index}">${body}</sheetData>`;
    })
    .join('');
  return (
    `${XML_DECLARATION}<externalLink xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<externalBook r:id="rId1"><sheetNames>${names}</sheetNames><sheetDataSet>${sheetData}</sheetDataSet></externalBook></externalLink>`
  );
}

// A small pivot table over Data!A1:B4: one row field (Key) and the sum of Value. The cache holds no
// records and refreshes on load.
const PIVOT_CACHE_DEFINITION_XML =
  `${XML_DECLARATION}<pivotCacheDefinition xmlns="${NS_MAIN}" xmlns:r="${NS_REL}" refreshOnLoad="1" saveData="0" ` +
  'refreshedBy="Invented test material" refreshedDate="36526" createdVersion="6" refreshedVersion="6" ' +
  'minRefreshableVersion="3" recordCount="0">' +
  '<cacheSource type="worksheet"><worksheetSource ref="A1:B4" sheet="Data"/></cacheSource>' +
  '<cacheFields count="2">' +
  '<cacheField name="Key" numFmtId="0"><sharedItems containsSemiMixedTypes="0" containsString="0" containsNumber="1" containsInteger="1" minValue="10" maxValue="30" count="3"><n v="30"/><n v="10"/><n v="20"/></sharedItems></cacheField>' +
  '<cacheField name="Value" numFmtId="0"><sharedItems containsSemiMixedTypes="0" containsString="0" containsNumber="1" containsInteger="1" minValue="100" maxValue="300"/></cacheField>' +
  '</cacheFields></pivotCacheDefinition>';

const PIVOT_TABLE_XML =
  `${XML_DECLARATION}<pivotTableDefinition xmlns="${NS_MAIN}" name="PivotTable1" cacheId="1" dataCaption="Values" ` +
  'updatedVersion="6" minRefreshableVersion="3" createdVersion="6" useAutoFormatting="1" itemPrintTitles="1" indent="0" outline="1" outlineData="1">' +
  '<location ref="D1:E5" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/>' +
  '<pivotFields count="2"><pivotField axis="axisRow" showAll="0"><items count="4"><item x="0"/><item x="1"/><item x="2"/><item t="default"/></items></pivotField>' +
  '<pivotField dataField="1" showAll="0"/></pivotFields>' +
  '<rowFields count="1"><field x="0"/></rowFields>' +
  '<rowItems count="4"><i><x/></i><i><x v="1"/></i><i><x v="2"/></i><i t="grand"><x/></i></rowItems>' +
  '<colItems count="1"><i/></colItems>' +
  '<dataFields count="1"><dataField name="Sum of Value" fld="1" baseField="0" baseItem="0"/></dataFields>' +
  '</pivotTableDefinition>';

export function buildEntries(fixture: WorkbookFixture): ZipEntry[] {
  if (fixture.entries !== undefined) return fixture.entries();
  const files: { name: string; content: string | Uint8Array }[] = [];
  const overrides: { part: string; type: string }[] = [];
  const add = (name: string, content: string | Uint8Array, contentType?: string): void => {
    files.push({ name, content });
    if (contentType !== undefined) overrides.push({ part: `/${name}`, type: contentType });
  };

  const workbookRels: { id: string; type: string; target: string; external?: boolean }[] = [];
  let nextId = 1;
  const rid = (): string => `rId${nextId++}`;

  const sheetIds = fixture.sheets.map((sheet, i) => {
    const id = rid();
    workbookRels.push({ id, type: `${REL}/worksheet`, target: `worksheets/sheet${i + 1}.xml` });
    return id;
  });
  workbookRels.push({ id: rid(), type: `${REL}/styles`, target: 'styles.xml' });
  const linkIds = fixture.externalLinks.map((_, i) => {
    const id = rid();
    workbookRels.push({ id, type: `${REL}/externalLink`, target: `externalLinks/externalLink${i + 1}.xml` });
    return id;
  });
  if (fixture.macroPart) {
    workbookRels.push({
      id: rid(),
      type: 'http://schemas.microsoft.com/office/2006/relationships/vbaProject',
      target: 'vbaProject.bin',
    });
  }
  const hasPivot = fixture.sheets.some((s) => s.pivotTable === true);
  let pivotCacheId = '';
  if (hasPivot) {
    pivotCacheId = rid();
    workbookRels.push({
      id: pivotCacheId,
      type: `${REL}/pivotCacheDefinition`,
      target: 'pivotCache/pivotCacheDefinition1.xml',
    });
  }

  const sheetsXml = fixture.sheets
    .map((s, i) => {
      const state = s.state === undefined ? '' : ` state="${s.state}"`;
      return `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}"${state} r:id="${sheetIds[i]}"/>`;
    })
    .join('');
  const externalXml =
    linkIds.length === 0
      ? ''
      : `<externalReferences>${linkIds.map((id) => `<externalReference r:id="${id}"/>`).join('')}</externalReferences>`;
  const namesXml =
    fixture.definedNames.length === 0
      ? ''
      : `<definedNames>${fixture.definedNames
          .map((n) => {
            const local = n.localSheetId === undefined ? '' : ` localSheetId="${n.localSheetId}"`;
            return `<definedName name="${escapeXml(n.name)}"${local}>${escapeXml(n.refersTo)}</definedName>`;
          })
          .join('')}</definedNames>`;
  const pivotXml = hasPivot ? `<pivotCaches><pivotCache cacheId="1" r:id="${pivotCacheId}"/></pivotCaches>` : '';
  const workbook =
    `${XML_DECLARATION}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><bookViews><workbookView/></bookViews>` +
    `<sheets>${sheetsXml}</sheets>${externalXml}${namesXml}<calcPr calcId="191029"/>${pivotXml}</workbook>`;

  add(
    'xl/workbook.xml',
    workbook,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  );
  add('xl/_rels/workbook.xml.rels', relationships(workbookRels));
  add('xl/styles.xml', STYLES_XML, 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml');
  fixture.sheets.forEach((sheet, i) => {
    add(
      `xl/worksheets/sheet${i + 1}.xml`,
      sheetXml(sheet),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
    );
    if (sheet.pivotTable === true) {
      add(
        `xl/worksheets/_rels/sheet${i + 1}.xml.rels`,
        relationships([{ id: 'rId1', type: `${REL}/pivotTable`, target: '../pivotTables/pivotTable1.xml' }]),
      );
    }
  });
  fixture.externalLinks.forEach((link, i) => {
    add(
      `xl/externalLinks/externalLink${i + 1}.xml`,
      externalLinkXml(link),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml',
    );
    add(
      `xl/externalLinks/_rels/externalLink${i + 1}.xml.rels`,
      relationships([{ id: 'rId1', type: `${REL}/externalLinkPath`, target: link.target, external: true }]),
    );
  });
  if (fixture.macroPart) add('xl/vbaProject.bin', encoder.encode(MACRO_PLACEHOLDER));
  if (hasPivot) {
    add(
      'xl/pivotCache/pivotCacheDefinition1.xml',
      PIVOT_CACHE_DEFINITION_XML,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml',
    );
    add(
      'xl/pivotTables/pivotTable1.xml',
      PIVOT_TABLE_XML,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml',
    );
    add(
      'xl/pivotTables/_rels/pivotTable1.xml.rels',
      relationships([
        { id: 'rId1', type: `${REL}/pivotCacheDefinition`, target: '../pivotCache/pivotCacheDefinition1.xml' },
      ]),
    );
  }

  add(
    'docProps/core.xml',
    `${XML_DECLARATION}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${escapeXml(TITLE)}</dc:title><dc:creator>${escapeXml(TITLE)}</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${FIXED_ISO_DATE}</dcterms:created>` +
      `<dcterms:modified xsi:type="dcterms:W3CDTF">${FIXED_ISO_DATE}</dcterms:modified></cp:coreProperties>`,
    'application/vnd.openxmlformats-package.core-properties+xml',
  );
  add(
    'docProps/app.xml',
    `${XML_DECLARATION}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
      '<Application>Coldspot sample generator</Application></Properties>',
    'application/vnd.openxmlformats-officedocument.extended-properties+xml',
  );

  const defaults =
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (fixture.macroPart ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' : '');
  const contentTypes =
    `${XML_DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults}` +
    overrides.map((o) => `<Override PartName="${o.part}" ContentType="${o.type}"/>`).join('') +
    '</Types>';
  const rootRels = relationships([
    { id: 'rId1', type: `${REL}/officeDocument`, target: 'xl/workbook.xml' },
    {
      id: 'rId2',
      type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
      target: 'docProps/core.xml',
    },
    { id: 'rId3', type: `${REL}/extended-properties`, target: 'docProps/app.xml' },
  ]);

  // [Content_Types].xml comes first, as in a package Excel writes.
  const all = [
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    ...files,
  ];
  return all.map((f) => ({
    name: f.name,
    data: typeof f.content === 'string' ? encoder.encode(f.content) : f.content,
  }));
}

function u16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function u32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

// Writes a zip of stored (uncompressed) entries in the given order, so the bytes depend only on the
// entries. Every entry carries the same fixed DOS date and time.
export function zipStored(entries: ZipEntry[]): Uint8Array {
  const chunks: number[][] = [];
  const central: number[][] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = [...encoder.encode(entry.name)];
    const crc = crc32(entry.data);
    const size = entry.data.length;
    const local = [
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(DOS_TIME), ...u16(DOS_DATE),
      ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...name,
    ];
    chunks.push(local, [...entry.data]);
    central.push([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(DOS_TIME), ...u16(DOS_DATE),
      ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(0), ...u32(offset), ...name,
    ]);
    offset += local.length + size;
  }
  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = [
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length),
    ...u32(centralSize), ...u32(offset), ...u16(0),
  ];
  return Uint8Array.from([...chunks.flat(), ...central.flat(), ...end]);
}

export function buildWorkbook(fixture: WorkbookFixture): Uint8Array {
  return zipStored(buildEntries(fixture));
}
