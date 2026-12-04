// The rules of the Overview card as the mock's `.cover` rows (spec cold-read-design, Requirement 32,
// items 2 and 6). Pure: no DOM or React. A row has a status, the cells the rule watches and the cells
// it moves, as real A1 addresses on real sheets, and the words the row shows.

import { parseCellAddress } from '../../model/address';
import { sheetKey } from '../cellIndex';
import type { ResolvedBinding, ResolvedCell, RuleId } from '../types';

export type CoverStatus = 'broken' | 'holds' | 'cant' | 'fix' | 'none';

export interface CellRef {
  sheet: string;
  /** Canonical A1 address. */
  address: string;
}

export interface CoverRule {
  id: RuleId;
  /** Position in the rule list, from 1. */
  number: number;
  status: CoverStatus;
  watches: CellRef[];
  moves: CellRef[];
  /** Caveats the rule view carries, such as a lookup warning on a rule that held. */
  notes: string[];
}

/** The most cells named in one line before it says "and N more". */
const NAMED_LIMIT = 6;

function refOf(cell: ResolvedCell): CellRef {
  const parsed = parseCellAddress(cell.address);
  return { sheet: cell.sheet, address: parsed.ok ? parsed.canonical : cell.address };
}

function unique(cells: readonly CellRef[]): CellRef[] {
  const seen = new Set<string>();
  const out: CellRef[] = [];
  for (const cell of cells) {
    const key = `${sheetKey(cell.sheet)}!${cell.address}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cell);
  }
  return out;
}

/** The cell a rule watches and the cells it moves, in the rule's own order. */
export function bindingCells(binding: ResolvedBinding): { watches: CellRef[]; moves: CellRef[] } {
  switch (binding.kind) {
    case 'direction':
      return { watches: [refOf(binding.watched)], moves: [refOf(binding.input.cell)] };
    case 'offsetting':
      return {
        watches: [refOf(binding.watched)],
        moves: unique([refOf(binding.base.cell), refOf(binding.refund), refOf(binding.rebooking)]),
      };
    case 'bounds':
      return { watches: [refOf(binding.watched)], moves: unique(binding.inputs.map((i) => refOf(i.cell))) };
    case 'totals':
      return { watches: [refOf(binding.total)], moves: unique(binding.inputs.map((i) => refOf(i.cell))) };
    case 'resort':
      return { watches: [refOf(binding.watched)], moves: unique(binding.block.cells.map(refOf)) };
  }
}

export function coverRule(
  id: RuleId,
  number: number,
  status: CoverStatus,
  binding: ResolvedBinding | undefined,
  notes: readonly string[] = [],
): CoverRule {
  const cells = binding === undefined ? { watches: [], moves: [] } : bindingCells(binding);
  return { id, number, status, ...cells, notes: [...notes] };
}

function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;
}

function nameCells(cells: readonly CellRef[], here: string): string {
  const named = cells.slice(0, NAMED_LIMIT).map((c) => (sheetKey(c.sheet) === sheetKey(here) ? c.address : `${c.sheet}!${c.address}`));
  const more = cells.length - named.length;
  if (more > 0) return `${named.join(', ')} and ${more} more`;
  return joinWords(named);
}

/** "Watches M21. Moves B19, B20 and B21." A cell on another sheet than `here` carries its sheet name. */
export function coverCellsLine(rule: CoverRule, here: string): string {
  const parts: string[] = [];
  if (rule.watches.length > 0) parts.push(`Watches ${nameCells(rule.watches, here)}.`);
  if (rule.moves.length > 0) parts.push(`Moves ${nameCells(rule.moves, here)}.`);
  return parts.join(' ');
}

export function coverTitle(rule: CoverRule): string {
  switch (rule.status) {
    case 'broken':
      return `Rule ${rule.number} broke`;
    case 'holds':
      return `Rule ${rule.number} held`;
    case 'cant':
      return `Rule ${rule.number} could not be tested`;
    case 'fix':
      return `Rule ${rule.number} needs a fix`;
    case 'none':
      return `Rule ${rule.number} is not checked yet`;
  }
}

export type DotStatus = 'broken' | 'holds' | 'cant' | 'plain';

/**
 * The status dot of a sheet pill: broken if a rule broke on the sheet, else holds if a rule held there,
 * else can't test if a rule could not be tested there, else plain. A rule is on the sheet of the cell it
 * watches.
 */
export function sheetDot(sheet: string, rules: readonly CoverRule[]): DotStatus {
  const on = rules.filter((r) => r.watches.some((w) => sheetKey(w.sheet) === sheetKey(sheet)));
  if (on.some((r) => r.status === 'broken')) return 'broken';
  if (on.some((r) => r.status === 'holds')) return 'holds';
  if (on.some((r) => r.status === 'cant')) return 'cant';
  return 'plain';
}
