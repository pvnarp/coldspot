import {
  externalLinkFinding,
  macrosFinding,
  pivotTableFinding,
  type Finding,
} from '../model/findings';
import type { ExternalLinkModel } from '../model/workbook';
import {
  elementsNamed,
  readRelationships,
  relationshipIdOf,
  relationships,
  sheetParts,
  unescapeXml,
  type ReadText,
} from './packageXml';

// Pure package inspection for out-of-scope features (12.1, 12.2, 12.3, 12.5, 12.6).
// Entry names have the `Root Entry/` prefix and the pseudo entry already removed by the adapter.
// XML elements are matched under any namespace prefix.

export interface PackageInspection {
  readonly notices: Finding[];
  readonly externalLinks: ExternalLinkModel[];
}

export type { ReadText };

const WORKBOOK_PART = 'xl/workbook.xml';
const WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels';
const PIVOT_PART = /^xl\/pivotTables\/pivotTable[^/]*\.xml$/;
const LINK_PART = /^xl\/externalLinks\/externalLink[^/]*\.xml$/;
const SHEET_RELS = /^xl\/worksheets\/_rels\/([^/]+)\.rels$/;

// Sheet name by part path (`xl/worksheets/sheet1.xml`), from workbook.xml and its rels.
function sheetNamesByPart(readText: ReadText): Map<string, string> {
  const result = new Map<string, string>();
  for (const sheet of sheetParts(readText)) result.set(sheet.part, sheet.name);
  return result;
}

function pivotSheetName(
  pivotPart: string,
  entryNames: readonly string[],
  readText: ReadText,
  sheetNames: Map<string, string>,
): string | undefined {
  for (const entry of [...entryNames].sort()) {
    const match = SHEET_RELS.exec(entry);
    if (match === null) continue;
    const sheetPart = `xl/worksheets/${(match[1] ?? '')}`;
    const targets = relationships(readText(entry), 'xl/worksheets');
    for (const target of targets.values()) {
      if (target === pivotPart) return sheetNames.get(sheetPart);
    }
  }
  return undefined;
}

function baseName(target: string): string | null {
  const unescaped = unescapeXml(target);
  const last = unescaped.split(/[\\/]/).pop() ?? '';
  if (last === '') return null;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

// The file of a link part: the relationship whose Id equals the id of its <externalBook>. When the
// part names no book id, a rels file with exactly one relationship gives that one. With several
// relationships and no book id the file is unknown, never a guess.
function linkFile(part: string, readText: ReadText): string | null {
  const slash = part.lastIndexOf('/');
  const folder = part.slice(0, slash);
  const entries = readRelationships(readText(`${folder}/_rels/${part.slice(slash + 1)}.rels`));
  const partXml = readText(part);
  const book = partXml === undefined ? undefined : elementsNamed(partXml, 'externalBook')[0];
  const bookId = book === undefined ? undefined : relationshipIdOf(book);
  const chosen = bookId !== undefined ? entries.find((entry) => entry.id === bookId) : entries.length === 1 ? entries[0] : undefined;
  return chosen === undefined ? null : baseName(chosen.target);
}

function readExternalLinks(readText: ReadText): ExternalLinkModel[] {
  const workbook = readText(WORKBOOK_PART);
  if (workbook === undefined) return [];
  const rels = relationships(readText(WORKBOOK_RELS), 'xl');
  const links: ExternalLinkModel[] = [];
  for (const reference of elementsNamed(workbook, 'externalReference')) {
    const id = relationshipIdOf(reference);
    const part = id === undefined ? undefined : rels.get(id);
    links.push({ index: links.length + 1, file: part === undefined ? null : linkFile(part, readText) });
  }
  return links;
}

export function inspectPackage(entryNames: readonly string[], readText: ReadText): PackageInspection {
  const notices: Finding[] = [];
  const hasMacros = entryNames.some(
    (name) => name === 'xl/vbaProject.bin' || name.startsWith('xl/macrosheets/'),
  );
  if (hasMacros) notices.push(macrosFinding());

  const pivots = entryNames.filter((name) => PIVOT_PART.test(name));
  if (pivots.length > 0) {
    const sheetNames = sheetNamesByPart(readText);
    for (const pivot of pivots) {
      notices.push(pivotTableFinding(pivotSheetName(pivot, entryNames, readText, sheetNames)));
    }
  }

  const hasLinks = entryNames.some((name) => LINK_PART.test(name));
  if (hasLinks) notices.push(externalLinkFinding());
  return { notices, externalLinks: hasLinks ? readExternalLinks(readText) : [] };
}
