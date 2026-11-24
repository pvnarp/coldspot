import { parseCellAddress } from '../model/address';
import { locateWorksheets, readAttributes, unescapeFormulaXml, type ReadText } from './packageXml';
import { shiftFormula } from './shiftFormula';
import type { SheetJsWorkbook } from './toModel';

// SheetJS 0.20.3 expands a shared formula by running a regular expression over the formula text
// of the master cell, so it also shifts address-shaped text inside a string ("A1" becomes "A2") and
// inside a quoted sheet name. It also gives no formula to a follower written as a self-closing,
// prefixed element (`<x:f t="shared" si="0"/>`). This module redoes the expansion from the worksheet
// XML: it reads the master text (XML-decoded here, so a character reference above U+FFFF and a run
// of line breaks come out as written) and every follower of each group, and gives each follower the
// master text shifted by shiftFormula, which moves only reference tokens.
//
// The master of a group is the first `<f t="shared" si="n">` that has formula text and a `ref`
// attribute (the OOXML definition of `si`). Every later element of the group is a follower, and any
// text it carries is ignored. A follower is shifted by its distance from the master cell, as SheetJS
// does (it ignores the `ref` range).
//
// Limits: a follower with no master before it in the document is left as SheetJS gave it. A shared
// formula cell with no `r` attribute cannot be placed and gives undefined.

// The body of a cell or formula element may hold CDATA, whose text can contain a closing tag
// (`<![CDATA[SUBSTITUTE(A1,"</f>","")]]>`). A CDATA section is matched whole, and a lone `<![CDATA[`
// that never closes is not matched, so the element does not match either.
const BODY = '((?:<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|(?!<!\\[CDATA\\[)[\\s\\S])*?)';
export const CELL_ELEMENT = new RegExp(
  `<(?:[A-Za-z_][\\w.-]*:)?c(?=[\\s>/])((?:[^>"']|"[^"]*"|'[^']*')*?)(?:/>|>${BODY}</(?:[A-Za-z_][\\w.-]*:)?c>)`,
  'g',
);
export const FORMULA_ELEMENT = new RegExp(
  `<(?:[A-Za-z_][\\w.-]*:)?f(?=[\\s>/])((?:[^>"']|"[^"]*"|'[^']*')*?)(?:/>|>${BODY}</(?:[A-Za-z_][\\w.-]*:)?f>)`,
);

interface Follower {
  readonly address: string;
  readonly master: string;
  readonly masterText: string;
}

interface Master {
  readonly address: string;
  readonly text: string;
}

// The followers of the shared formula groups in one worksheet part, in document order, or undefined
// when a shared formula cell has no address.
function readFollowers(xml: string): Follower[] | undefined {
  const masters = new Map<number, Master>();
  const followers: Follower[] = [];
  for (const cell of xml.matchAll(CELL_ELEMENT)) {
    const body = cell[2];
    if (body === undefined) continue;
    const formula = FORMULA_ELEMENT.exec(body);
    if (formula === null) continue;
    const attributes = readAttributes(formula[1] ?? '');
    if (attributes.get('t') !== 'shared') continue;
    const group = parseInt(attributes.get('si') ?? '', 10);
    if (!Number.isInteger(group)) continue;
    const address = readAttributes(cell[1] ?? '').get('r');
    if (address === undefined) return undefined;
    const known = masters.get(group);
    if (known === undefined) {
      const text = formula[2] ?? '';
      if (text !== '' && attributes.has('ref')) masters.set(group, { address, text: unescapeFormulaXml(text) });
      continue;
    }
    followers.push({ address, master: known.address, masterText: known.text });
  }
  return followers;
}

// A workbook whose shared formula followers hold the text shiftFormula gives. Returns undefined when
// a worksheet cannot be read well enough to place its shared formulas.
export function restoreSharedFormulas(
  workbook: SheetJsWorkbook,
  names: readonly string[],
  readText: ReadText,
): SheetJsWorkbook | undefined {
  const sheets: Record<string, Readonly<Record<string, unknown>> | undefined> = { ...workbook.Sheets };
  for (const located of locateWorksheets(workbook, names, readText)) {
    const xml = readText(located.part);
    if (xml === undefined || !xml.includes('shared')) continue;
    const followers = readFollowers(xml);
    if (followers === undefined) return undefined;
    if (followers.length === 0) continue;
    const fixed: Record<string, unknown> = { ...located.sheet };
    for (const follower of followers) {
      const master = parseCellAddress(follower.master);
      const target = parseCellAddress(follower.address);
      if (!master.ok || !target.ok) continue;
      const existing = located.sheet[follower.address];
      const base = typeof existing === 'object' && existing !== null ? (existing as Record<string, unknown>) : { t: 'z' };
      fixed[follower.address] = {
        ...base,
        f: shiftFormula(follower.masterText, target.column - master.column, target.row - master.row),
      };
    }
    sheets[located.name] = fixed;
  }
  return { ...workbook, Sheets: sheets };
}
