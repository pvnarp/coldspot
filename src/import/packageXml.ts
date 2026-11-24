// Small, pure helpers for reading the XML parts of a package by text. They match elements under any
// namespace prefix (`sheet`, `x:sheet`), because a file may bind the main namespace to a prefix.
// This is a text reader, not an XML parser: it covers the shapes the importer needs.

import type { SheetJsWorkbook } from './toModel';

export type ReadText = (entryName: string) => string | undefined;

export interface LocatedSheet {
  readonly name: string;
  readonly sheet: Readonly<Record<string, unknown>>;
  // The worksheet part of this sheet that the package holds.
  readonly part: string;
}

// The sheets of a SheetJS workbook that have a worksheet part in the package, in workbook order. The
// part comes from the workbook relationships, or is `xl/worksheets/sheetN.xml` when they name none.
// The part list and the part-by-name map are built once.
export function locateWorksheets(
  workbook: SheetJsWorkbook,
  names: readonly string[],
  readText: ReadText,
): LocatedSheet[] {
  const present = new Set(names);
  const partOf = new Map(sheetParts(readText).map((entry) => [entry.name, entry.part]));
  const found: LocatedSheet[] = [];
  workbook.SheetNames.forEach((name, index) => {
    const sheet = workbook.Sheets[name];
    const part = partOf.get(name) ?? `xl/worksheets/sheet${String(index + 1)}.xml`;
    if (sheet !== undefined && present.has(part)) found.push({ name, sheet, part });
  });
  return found;
}

// Attribute text of a tag: quote-aware, so a `>` inside a value does not end it.
const ATTRIBUTE_TEXT = '((?:[^>"\']|"[^"]*"|\'[^\']*\')*?)';
const PREFIX = '(?:[A-Za-z_][\\w.-]*:)?';

export function readAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of tag.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const name = match[1];
    const value = match[2] ?? match[3];
    if (name !== undefined && value !== undefined) attributes.set(name, value);
  }
  return attributes;
}

// The attributes of every element with this local name, whatever its prefix, in document order.
export function elementsNamed(xml: string, element: string): Map<string, string>[] {
  const pattern = new RegExp(`<${PREFIX}${element}(?=[\\s/>])${ATTRIBUTE_TEXT}/?>`, 'g');
  return [...xml.matchAll(pattern)].map((match) => readAttributes(match[1] ?? ''));
}

// The relationship id an element carries in an attribute such as `r:id`, whatever its prefix.
export function relationshipIdOf(attributes: ReadonlyMap<string, string>): string | undefined {
  const plain = attributes.get('r:id');
  if (plain !== undefined) return plain;
  for (const [name, value] of attributes) {
    if (/^[A-Za-z_][\w.-]*:id$/.test(name)) return value;
  }
  return undefined;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

// One pass: each reference is replaced once and its result is never read again, so `&#38;amp;` gives
// the text `&amp;`. A numeric reference to a code point above U+10FFFF makes String.fromCodePoint
// throw a RangeError, which the importer maps to `unreadable` (requirement 3.3).
function decodeReferences(text: string): string {
  return text.replace(/&(?:(lt|gt|quot|apos|amp)|#([0-9]+)|#x([0-9a-fA-F]+));/g, (all, name?: string, dec?: string, hex?: string) => {
    if (name !== undefined) return NAMED_ENTITIES[name] ?? all;
    return String.fromCodePoint(dec !== undefined ? parseInt(dec, 10) : parseInt(hex ?? '', 16));
  });
}

export function unescapeXml(text: string): string {
  return decodeReferences(text);
}

// The text of a formula element as SheetJS 0.20.3 decodes it for a shared master, except that a
// numeric reference above U+FFFF gives its code point. Text inside a CDATA section is kept as
// written, without the delimiters. Text outside is decoded in one pass, and then each `_xHHHH_`
// escape (22.4.2.4 bstr) becomes the UTF-16 unit it names, in one pass too, so `_x005F_x000D_` gives
// the text `_x000D_`.
export function unescapeFormulaXml(text: string): string {
  let result = '';
  let at = 0;
  for (;;) {
    const open = text.indexOf('<![CDATA[', at);
    const close = open === -1 ? -1 : text.indexOf(']]>', open + 9);
    if (open === -1 || close === -1) return result + decodeEscapes(text.slice(at));
    result += decodeEscapes(text.slice(at, open)) + text.slice(open + 9, close);
    at = close + 3;
  }
}

function decodeEscapes(text: string): string {
  return decodeReferences(text).replace(/_x([0-9a-fA-F]{4})_/g, (_all, code: string) =>
    String.fromCharCode(parseInt(code, 16)),
  );
}

// Resolves a relationship target against the folder of the part that owns the rels file.
export function resolveTarget(folder: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = folder === '' ? [] : folder.split('/');
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop();
    else if (piece !== '.' && piece !== '') parts.push(piece);
  }
  return parts.join('/');
}

export interface RelationshipEntry {
  readonly id: string;
  // The Target attribute as written, still XML-escaped.
  readonly target: string;
}

export function readRelationships(xml: string | undefined): RelationshipEntry[] {
  if (xml === undefined) return [];
  const found: RelationshipEntry[] = [];
  for (const attributes of elementsNamed(xml, 'Relationship')) {
    const id = attributes.get('Id');
    const target = attributes.get('Target');
    if (id !== undefined && target !== undefined) found.push({ id, target });
  }
  return found;
}

// Part path by relationship id, with each target resolved against the folder.
export function relationships(xml: string | undefined, folder: string): Map<string, string> {
  const byId = new Map<string, string>();
  for (const entry of readRelationships(xml)) byId.set(entry.id, resolveTarget(folder, unescapeXml(entry.target)));
  return byId;
}

export interface SheetPart {
  readonly name: string;
  readonly part: string;
}

// The sheets of xl/workbook.xml with the part each one lives in, from its relationships.
export function sheetParts(readText: ReadText): SheetPart[] {
  const workbook = readText('xl/workbook.xml');
  if (workbook === undefined) return [];
  const rels = relationships(readText('xl/_rels/workbook.xml.rels'), 'xl');
  const result: SheetPart[] = [];
  for (const sheet of elementsNamed(workbook, 'sheet')) {
    const name = sheet.get('name');
    const id = relationshipIdOf(sheet);
    if (name === undefined || id === undefined) continue;
    const part = rels.get(id);
    if (part !== undefined) result.push({ name: unescapeXml(name), part });
  }
  return result;
}
