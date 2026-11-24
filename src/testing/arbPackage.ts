import fc from 'fast-check';
import { buildZip } from './packageBuilder';
import { MAIN_NS, REL_NS, worksheetXml } from './xlsxParts';

// Generated package contents for the out-of-scope notices (Property 24). A PackageSpec says what
// the package holds. buildPackage turns it into entry names and rels text, so a test can compare
// the notices with the spec instead of with the entry names.

export type MacroSpec = 'none' | 'vbaProject' | 'macrosheets';
export type PivotMapping = 'mapped' | 'unmapped' | 'otherTarget';
export type LinkTargetForm = 'plain' | 'windowsPath' | 'relativePath';

export interface PivotSpec {
  readonly part: number;
  readonly mapping: PivotMapping;
  // Index into `sheetNames`, used when the mapping is 'mapped'.
  readonly sheetIndex: number;
  // Whether the rels target is relative (`../pivotTables/...`) or rooted (`/xl/pivotTables/...`).
  readonly rooted: boolean;
}

export interface LinkSpec {
  readonly part: number;
  // null: the part has no rels file, so the file is unknown.
  readonly file: string | null;
  readonly form: LinkTargetForm;
}

export interface PackageSpec {
  readonly macros: MacroSpec;
  readonly macroSheetCount: number;
  readonly sheetNames: readonly string[];
  readonly pivots: readonly PivotSpec[];
  // In the order of the `externalReference` elements.
  readonly links: readonly LinkSpec[];
  readonly noise: readonly string[];
}

export interface BuiltPackage {
  readonly entryNames: string[];
  readonly parts: ReadonlyMap<string, string>;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// File names are plain letters, digits, space, dot, dash, underscore and ampersand. A space is
// written %20 in the target, as Excel does, and an ampersand is escaped in the XML.
function targetFor(file: string, form: LinkTargetForm): string {
  const encoded = file.replace(/ /g, '%20');
  if (form === 'windowsPath') return `file:///C:\\Users\\x\\${encoded}`;
  if (form === 'relativePath') return `../data/${encoded}`;
  return encoded;
}

function sheetPart(index: number): string {
  return `xl/worksheets/sheet${index + 1}.xml`;
}

export function pivotEntry(part: number): string {
  return `xl/pivotTables/pivotTable${part}.xml`;
}

export function linkEntry(part: number): string {
  return `xl/externalLinks/externalLink${part}.xml`;
}

export function buildPackage(spec: PackageSpec, order: (names: string[]) => string[]): BuiltPackage {
  const parts = new Map<string, string>();
  const names: string[] = ['[Content_Types].xml', 'xl/workbook.xml', ...spec.noise];

  const sheets = spec.sheetNames
    .map((name, i) => `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');
  const references = spec.links
    .map((link) => `<externalReference r:id="rIdL${link.part}"/>`)
    .join('');
  parts.set(
    'xl/workbook.xml',
    `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheets}</sheets>` +
      (spec.links.length > 0 ? `<externalReferences>${references}</externalReferences>` : '') +
      '</workbook>',
  );
  const relationships =
    spec.sheetNames
      .map((_name, i) => {
        const target = i % 2 === 0 ? `worksheets/sheet${i + 1}.xml` : `/${sheetPart(i)}`;
        return `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="${target}"/>`;
      })
      .join('') +
    spec.links
      .map(
        (link) =>
          `<Relationship Id="rIdL${link.part}" Type="${REL_NS}/externalLink" Target="externalLinks/externalLink${link.part}.xml"/>`,
      )
      .join('');
  parts.set('xl/_rels/workbook.xml.rels', `<Relationships>${relationships}</Relationships>`);
  for (let i = 0; i < spec.sheetNames.length; i += 1) names.push(sheetPart(i));

  if (spec.macros === 'vbaProject') names.push('xl/vbaProject.bin');
  if (spec.macros === 'macrosheets') {
    for (let i = 1; i <= spec.macroSheetCount; i += 1) names.push(`xl/macrosheets/sheet${i}.xml`);
  }

  const sheetRels = new Map<number, string[]>();
  for (const pivot of spec.pivots) {
    names.push(pivotEntry(pivot.part));
    if (pivot.mapping === 'unmapped') continue;
    const index = pivot.mapping === 'mapped' ? pivot.sheetIndex : 0;
    const target =
      pivot.mapping === 'otherTarget'
        ? '../drawings/drawing1.xml'
        : pivot.rooted
          ? `/${pivotEntry(pivot.part)}`
          : `../pivotTables/pivotTable${pivot.part}.xml`;
    const list = sheetRels.get(index) ?? [];
    list.push(`<Relationship Id="rIdP${pivot.part}" Type="t" Target="${target}"/>`);
    sheetRels.set(index, list);
  }
  for (const [index, list] of sheetRels) {
    const entry = `xl/worksheets/_rels/sheet${index + 1}.xml.rels`;
    names.push(entry);
    parts.set(entry, `<Relationships>${list.join('')}</Relationships>`);
  }

  for (const link of spec.links) {
    names.push(linkEntry(link.part));
    if (link.file === null) continue;
    const rels = `xl/externalLinks/_rels/externalLink${link.part}.xml.rels`;
    names.push(rels);
    parts.set(
      rels,
      `<Relationships><Relationship Id="rId1" Type="t" Target="${escapeXml(targetFor(link.file, link.form))}" TargetMode="External"/></Relationships>`,
    );
  }
  return { entryNames: order(names), parts };
}

// The zip bytes of a built package, so that importWorkbook can read it: every entry gets content
// (the zip writer drops empty entries), each worksheet holds one number in A1, and the content
// types part names the workbook part. Entry content that the built package does not define is "x".
export function packageBytes(spec: PackageSpec, built: BuiltPackage): Uint8Array {
  const contentTypes =
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '</Types>';
  const sheetText = worksheetXml('<row r="1"><c r="A1"><v>1</v></c></row>');
  const sheetParts = new Set(spec.sheetNames.map((_name, i) => sheetPart(i)));
  // buildPackage defines the workbook rels text but leaves it out of the entry names, so add it here.
  const names = [...built.entryNames, ...[...built.parts.keys()].filter((name) => !built.entryNames.includes(name))];
  return buildZip(
    names.map((name) => ({
      name,
      text:
        name === '[Content_Types].xml'
          ? contentTypes
          : sheetParts.has(name)
            ? sheetText
            : (built.parts.get(name) ?? 'x'),
    })),
  );
}

const NOISE_ENTRIES = [
  'xl/styles.xml',
  'xl/sharedStrings.xml',
  'xl/media/image1.png',
  'xl/drawings/drawing1.xml',
  'xl/pivotCache/pivotCacheDefinition1.xml',
  'xl/pivotTables/_rels/pivotTable1.xml.rels',
  'xl/macrosheet/sheet1.xml',
  'xl/vbaProject.txt',
  'docProps/app.xml',
  'docProps/core.xml',
];

const SHEET_CHARS = ['A', 'b', 'Z', '7', ' ', '&', '<', '>', '"', "'", 'é', '_', '-'];
const FILE_CHARS = ['A', 'b', 'Q', '3', ' ', '&', '_', '-', '.'];

const arbSheetName: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...SHEET_CHARS), { minLength: 1, maxLength: 8 })
  .map((chars) => chars.join(''));

const arbFileName: fc.Arbitrary<string> = fc
  .tuple(
    fc.array(fc.constantFrom(...FILE_CHARS), { minLength: 1, maxLength: 8 }),
    fc.constantFrom('.xlsx', '.xlsm', '.xls'),
  )
  .map(([chars, extension]) => `${chars.join('')}${extension}`);

export const arbPackageSpec: fc.Arbitrary<PackageSpec> = fc
  .uniqueArray(arbSheetName, { minLength: 1, maxLength: 4 })
  .chain((sheetNames) =>
    fc.record({
      macros: fc.constantFrom<MacroSpec>('none', 'vbaProject', 'macrosheets'),
      macroSheetCount: fc.integer({ min: 1, max: 3 }),
      sheetNames: fc.constant(sheetNames),
      pivots: fc
        .uniqueArray(fc.integer({ min: 1, max: 6 }), { maxLength: 4 })
        .chain((parts) =>
          fc.tuple(
            ...parts.map((part) =>
              fc.record({
                part: fc.constant(part),
                mapping: fc.constantFrom<PivotMapping>('mapped', 'mapped', 'unmapped', 'otherTarget'),
                sheetIndex: fc.integer({ min: 0, max: sheetNames.length - 1 }),
                rooted: fc.boolean(),
              }),
            ),
          ),
        ),
      links: fc
        .uniqueArray(fc.integer({ min: 1, max: 6 }), { maxLength: 4 })
        .chain((parts) =>
          fc.tuple(
            ...parts.map((part) =>
              fc.record({
                part: fc.constant(part),
                file: fc.option(arbFileName, { nil: null }),
                form: fc.constantFrom<LinkTargetForm>('plain', 'windowsPath', 'relativePath'),
              }),
            ),
          ),
        ),
      noise: fc.subarray(NOISE_ENTRIES),
    }),
  );
