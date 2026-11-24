import { parseCellAddress } from '../model/address';
import { readAttributes, sheetParts, type ReadText } from './packageXml';
import { shiftFormula } from './shiftFormula';
import type { SheetJsWorkbook } from './toModel';

// SheetJS 0.20.3 expands a shared formula by running a regular expression over the formula text
// of the master cell, so it also shifts address-shaped text inside a string ("A1" becomes "A2") and
// inside a quoted sheet name. This module redoes the expansion: it reads which cells of each
// worksheet part are shared-formula followers, takes the master text that SheetJS returned
// (decoded, and not shifted, because a master cell is not moved), and shifts only the reference
// tokens with shiftFormula. The master is the cell that holds the formula text and `t="shared"`; a
// follower is shifted by its distance from that cell, as SheetJS does (it ignores the `ref` range).
//
// Limits: only the cells SheetJS gave a formula are changed, so a follower SheetJS did not expand
// stays as it was. A shared formula cell with no `r` attribute cannot be placed and gives undefined.

export const CELL_ELEMENT = new RegExp(
  '<(?:[A-Za-z_][\\w.-]*:)?c(?=[\\s>/])((?:[^>"\']|"[^"]*"|\'[^\']*\')*?)(?:/>|>([\\s\\S]*?)</(?:[A-Za-z_][\\w.-]*:)?c>)',
  'g',
);
export const FORMULA_ELEMENT = new RegExp(
  '<(?:[A-Za-z_][\\w.-]*:)?f(?=[\\s>/])((?:[^>"\']|"[^"]*"|\'[^\']*\')*?)(?:/>|>([\\s\\S]*?)</(?:[A-Za-z_][\\w.-]*:)?f>)',
);

interface Follower {
  readonly address: string;
  readonly master: string;
}

// The followers of the shared formula groups in one worksheet part, in document order, or undefined
// when a shared formula cell has no address.
function readFollowers(xml: string): Follower[] | undefined {
  const masters = new Map<number, string>();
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
    if ((formula[2] ?? '') !== '') {
      masters.set(group, address);
      continue;
    }
    const master = masters.get(group);
    if (master !== undefined) followers.push({ address, master });
  }
  return followers;
}

type SheetCells = Readonly<Record<string, unknown>>;

function formulaOf(sheet: SheetCells, address: string): string | undefined {
  const cell = sheet[address];
  if (typeof cell !== 'object' || cell === null) return undefined;
  const formula = (cell as Record<string, unknown>)['f'];
  return typeof formula === 'string' ? formula : undefined;
}

// A workbook whose shared formula followers hold the text shiftFormula gives. Returns undefined when
// a worksheet cannot be read well enough to place its shared formulas.
export function restoreSharedFormulas(
  workbook: SheetJsWorkbook,
  names: readonly string[],
  readText: ReadText,
): SheetJsWorkbook | undefined {
  const partOf = new Map(sheetParts(readText).map((entry) => [entry.name, entry.part]));
  const sheets: Record<string, Readonly<Record<string, unknown>> | undefined> = { ...workbook.Sheets };
  let placed = true;
  workbook.SheetNames.forEach((sheetName, index) => {
    const sheet = workbook.Sheets[sheetName];
    const part = partOf.get(sheetName) ?? `xl/worksheets/sheet${String(index + 1)}.xml`;
    if (sheet === undefined || !names.includes(part)) return;
    const xml = readText(part);
    if (xml === undefined || !xml.includes('shared')) return;
    const followers = readFollowers(xml);
    if (followers === undefined) {
      placed = false;
      return;
    }
    const fixed: Record<string, unknown> = { ...sheet };
    for (const follower of followers) {
      const masterText = formulaOf(sheet, follower.master);
      const cell = sheet[follower.address];
      const master = parseCellAddress(follower.master);
      const target = parseCellAddress(follower.address);
      if (masterText === undefined || formulaOf(sheet, follower.address) === undefined) continue;
      if (!master.ok || !target.ok || typeof cell !== 'object' || cell === null) continue;
      fixed[follower.address] = {
        ...(cell as Record<string, unknown>),
        f: shiftFormula(masterText, target.column - master.column, target.row - master.row),
      };
    }
    sheets[sheetName] = fixed;
  });
  if (!placed) return undefined;
  return { ...workbook, Sheets: sheets };
}
