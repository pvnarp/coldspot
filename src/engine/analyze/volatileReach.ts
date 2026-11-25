import type { CoverBox } from '../../import/arrayCover';
import { findFunctionCalls } from '../formula/calls';
import { expandDefinition, indexDefinitions, namesUsedBy, resolveIn, resolveInDefinition } from '../formula/names';
import type { NameDefinition } from '../formula/names';
import { VOLATILE_FUNCTIONS } from '../formula/ownReasons';
import { boxesReadBy } from '../formula/references';
import type { ReadBox } from '../formula/references';
import { tokenizeFormula } from '../formula/tokenize';
import { indexBoxes } from './boxIndex';
import type { BoxQuery } from './boxIndex';

// Volatile reach (design, Components, "Volatile reach"; owner decisions 2026-11-25, "Lookup
// arguments that read volatile cells" and "Lookup arguments that use volatile names"). A lookup
// argument is volatile when it calls RAND, RANDBETWEEN, NOW or TODAY, when it uses a defined name
// whose walk reaches one of those calls (the walk of the `volatileViaName` reason), or when it
// reads a cell with volatile reach: directly, through a range, or through a name whose definition
// reads it. Such an argument is never evaluated, so its value at load cannot decide a mark or a
// warning (PR #30 review round 2, blocking 1).

export interface VolatileReach {
  /** True when the argument text, in a formula on `sheet`, is volatile as above. */
  argumentIsVolatile(text: string, sheet: string): boolean;
}

export function hasVolatileCall(text: string): boolean {
  return findFunctionCalls(tokenizeFormula(text)).some((call) => VOLATILE_FUNCTIONS.has(call.name));
}

/** True when a text, in a formula on `sheet`, uses a name whose walk reaches a volatile call. */
export type VolatileNameCheck = (text: string, sheet: string) => boolean;

// The check behind the `volatileViaName` reason (the walk of `expandNames`), built once per
// workbook: the definitions are indexed once and each definition's result is kept, so a check
// costs the names the text uses, not the workbook's definitions (PR #30 review round 3, should
// fix 4).
export function volatileNameCheck(names: readonly NameDefinition[]): VolatileNameCheck {
  if (!names.some((d) => hasVolatileCall(d.text))) return () => false;
  const index = indexDefinitions(names);
  const known = new Map<NameDefinition, boolean>();
  const isVolatile = (def: NameDefinition): boolean => {
    let volatile = known.get(def);
    if (volatile === undefined) {
      volatile = expandDefinition(def, index, () => true).volatile.length > 0;
      known.set(def, volatile);
    }
    return volatile;
  };
  return (text, sheet) =>
    namesUsedBy(text).some((use) => {
      const def = resolveIn(use, sheet, index);
      return def !== undefined && isVolatile(def);
    });
}

// True when a formula's own text gives it the `volatile` or `volatileViaName` reason.
export function isVolatileRoot(text: string, sheet: string, volatileName: VolatileNameCheck): boolean {
  return hasVolatileCall(text) || volatileName(text, sheet);
}

/**
 * `reach` holds the rectangles of the cells with volatile reach, by model sheet name: each cell,
 * and the rectangle of each array formula it anchors.
 */
export function createVolatileReach(
  reach: ReadonlyMap<string, readonly CoverBox[]>,
  names: readonly NameDefinition[],
  volatileName: VolatileNameCheck = volatileNameCheck(names),
): VolatileReach {
  const queries = new Map<string, BoxQuery>();
  for (const [sheet, boxes] of reach) if (boxes.length > 0) queries.set(sheet.toLowerCase(), indexBoxes(boxes));
  const index = indexDefinitions(names);

  const hits = (box: ReadBox): boolean => {
    const ask = (query: BoxQuery): boolean => query(box.column1, box.row1, box.column2, box.row2, () => true);
    if (box.sheet !== null) {
      const query = queries.get(box.sheet.toLowerCase());
      return query !== undefined && ask(query);
    }
    for (const query of queries.values()) if (ask(query)) return true;
    return false;
  };

  // The rectangles a text reads, through the names it uses, each definition read once.
  const readsReach = (text: string, sheet: string): boolean => {
    if (boxesReadBy(text, sheet).some(hits)) return true;
    const seen = new Set<NameDefinition>();
    const pending = namesUsedBy(text)
      .map((use) => resolveIn(use, sheet, index))
      .filter((d): d is NameDefinition => d !== undefined);
    while (pending.length > 0) {
      const def = pending.pop() as NameDefinition;
      if (seen.has(def)) continue;
      seen.add(def);
      // A refused definition is never evaluated, so the walk ends there (design, "Name expansion";
      // PR #30 review round 3, blocking 1).
      if (!def.usable) continue;
      if (boxesReadBy(def.text, null).some(hits)) return true;
      for (const use of namesUsedBy(def.text)) {
        const next = resolveInDefinition(use, index);
        if (next !== undefined) pending.push(next);
      }
    }
    return false;
  };

  return {
    argumentIsVolatile(text, sheet) {
      if (hasVolatileCall(text)) return true;
      if (volatileName(text, sheet)) return true;
      return queries.size > 0 && readsReach(text, sheet);
    },
  };
}
