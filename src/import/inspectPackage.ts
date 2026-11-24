import {
  externalLinkFinding,
  macrosFinding,
  pivotTableFinding,
  type Finding,
} from '../model/findings';
import type { ExternalLinkModel } from '../model/workbook';

// Pure package inspection for out-of-scope features (12.1, 12.2, 12.3, 12.5, 12.6).
// Entry names have the `Root Entry/` prefix and the pseudo entry already removed by the adapter.

export interface PackageInspection {
  readonly notices: Finding[];
  readonly externalLinks: ExternalLinkModel[];
}

export type ReadText = (entryName: string) => string | undefined;

const WORKBOOK_PART = 'xl/workbook.xml';
const WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels';
const PIVOT_PART = /^xl\/pivotTables\/pivotTable[^/]*\.xml$/;
const LINK_PART = /^xl\/externalLinks\/externalLink[^/]*\.xml$/;
const SHEET_RELS = /^xl\/worksheets\/_rels\/([^/]+)\.rels$/;

function readAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of tag.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const name = match[1];
    const value = match[2] ?? match[3];
    if (name !== undefined && value !== undefined) attributes.set(name, value);
  }
  return attributes;
}

function elementsNamed(xml: string, element: string): Map<string, string>[] {
  const pattern = new RegExp(`<${element}(?=[\\s/>])([^>]*)>`, 'g');
  return [...xml.matchAll(pattern)].map((match) => readAttributes(match[1] ?? ''));
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_all, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_all, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

// Resolves a relationship target against the folder of the part that owns the rels file.
function resolveTarget(folder: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = folder === '' ? [] : folder.split('/');
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop();
    else if (piece !== '.' && piece !== '') parts.push(piece);
  }
  return parts.join('/');
}

function relationships(xml: string | undefined, folder: string): Map<string, string> {
  const byId = new Map<string, string>();
  if (xml === undefined) return byId;
  for (const attributes of elementsNamed(xml, 'Relationship')) {
    const id = attributes.get('Id');
    const target = attributes.get('Target');
    if (id !== undefined && target !== undefined) byId.set(id, resolveTarget(folder, unescapeXml(target)));
  }
  return byId;
}

// Sheet name by part path (`xl/worksheets/sheet1.xml`), from workbook.xml and its rels.
function sheetNamesByPart(readText: ReadText): Map<string, string> {
  const result = new Map<string, string>();
  const workbook = readText(WORKBOOK_PART);
  if (workbook === undefined) return result;
  const rels = relationships(readText(WORKBOOK_RELS), 'xl');
  for (const sheet of elementsNamed(workbook, 'sheet')) {
    const name = sheet.get('name');
    const id = sheet.get('r:id');
    if (name === undefined || id === undefined) continue;
    const part = rels.get(id);
    if (part !== undefined) result.set(part, unescapeXml(name));
  }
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

function readExternalLinks(readText: ReadText): ExternalLinkModel[] {
  const workbook = readText(WORKBOOK_PART);
  if (workbook === undefined) return [];
  const rels = relationships(readText(WORKBOOK_RELS), 'xl');
  const links: ExternalLinkModel[] = [];
  for (const reference of elementsNamed(workbook, 'externalReference')) {
    const id = reference.get('r:id');
    const part = id === undefined ? undefined : rels.get(id);
    let file: string | null = null;
    if (part !== undefined) {
      const slash = part.lastIndexOf('/');
      const folder = part.slice(0, slash);
      const relsXml = readText(`${folder}/_rels/${part.slice(slash + 1)}.rels`);
      if (relsXml !== undefined) {
        const first = elementsNamed(relsXml, 'Relationship')[0];
        const target = first?.get('Target');
        if (target !== undefined) file = baseName(target);
      }
    }
    links.push({ index: links.length + 1, file });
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
