// Reference for the name walk (Property 33). It is written as plain graph reachability over an
// abstract model of the definitions, so it shares no code and no decision order with
// `expandNames`: the production walk is a depth-first search with two sets, this reference
// computes reachable sets and checks for a path from a node back to itself.

export interface ReferenceUse {
  name: string;
  sheet?: string; // optional sheet qualifier
  workbookScope?: true; // written `[0]!Name`
}

export interface ReferenceDefinition {
  name: string;
  scope: string | null; // sheet name, or null for workbook scope
  usable: boolean;
  refs: ReferenceUse[]; // names the stored text uses, in any order
  funcs: string[]; // function names the stored text calls, upper case, prefixes removed
}

export interface ReferenceExpansion {
  name: string;
  ownUnusable: boolean;
  unsupported: string[];
  volatile: string[];
  unusable: string[];
  circular: boolean;
  indexOrOffset: boolean;
}

const VOLATILE: readonly string[] = ['NOW', 'RAND', 'RANDBETWEEN', 'TODAY'];

function lower(text: string): string {
  return text.toLowerCase();
}

function sameName(a: string, b: string): boolean {
  return lower(a) === lower(b);
}

// Index of the definition that holds a scope and name (letter case ignored). The engine keeps the
// first of several definitions that loaded, because it refuses a later duplicate as taken but
// accepts it after a refused one. When none loaded, the first one stands.
function holderIndex(defs: readonly ReferenceDefinition[], scope: string | null, name: string): number {
  const matching: number[] = [];
  defs.forEach((d, i) => {
    const sameScope = d.scope === null ? scope === null : scope !== null && sameName(d.scope, scope);
    if (sameScope && sameName(d.name, name)) matching.push(i);
  });
  const loaded = matching.find((i) => (defs[i] as ReferenceDefinition).usable);
  return loaded ?? matching[0] ?? -1;
}

// Index of the definition a use points at, or -1. Sheet scope first, then workbook scope. A
// workbook-scope definition looks at workbook scope only, and so does a use written `[0]!Name`.
function resolveIndex(
  defs: readonly ReferenceDefinition[],
  use: ReferenceUse,
  fromScope: string | null,
): number {
  if (fromScope !== null && use.workbookScope !== true) {
    const local = holderIndex(defs, use.sheet ?? fromScope, use.name);
    if (local >= 0) return local;
  }
  return holderIndex(defs, null, use.name);
}

// Loaded definitions that definition `index` points at. A name inside a definition resolves at
// workbook scope, as HyperFormula 3.5.0 does (PR #28 review round 2, blocking 1).
function loadedSuccessors(defs: readonly ReferenceDefinition[], index: number): number[] {
  const out: number[] = [];
  for (const use of (defs[index] as ReferenceDefinition).refs) {
    const target = resolveIndex(defs, use, null);
    if (target >= 0 && (defs[target] as ReferenceDefinition).usable) out.push(target);
  }
  return out;
}

// Every loaded definition reachable by one or more steps from the given starts (the starts
// themselves are included only when a path leads back to them, or when listed in `starts` and
// `includeStarts` is true).
function reachable(
  defs: readonly ReferenceDefinition[],
  starts: readonly number[],
  includeStarts: boolean,
): Set<number> {
  const seen = new Set<number>(includeStarts ? starts : []);
  const queue: number[] = includeStarts ? [...starts] : starts.flatMap((s) => loadedSuccessors(defs, s));
  for (const q of queue) seen.add(q);
  while (queue.length > 0) {
    const next = queue.pop() as number;
    for (const target of loadedSuccessors(defs, next)) {
      if (!seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return seen;
}

function expandStart(
  defs: readonly ReferenceDefinition[],
  start: number,
  isSupported: (functionName: string) => boolean,
): ReferenceExpansion {
  const def = defs[start] as ReferenceDefinition;
  const empty: ReferenceExpansion = {
    name: def.name,
    ownUnusable: !def.usable,
    unsupported: [],
    volatile: [],
    unusable: [],
    circular: false,
    indexOrOffset: false,
  };
  if (!def.usable) return empty;

  const region = reachable(defs, [start], true);
  const unsupported = new Set<string>();
  const volatile = new Set<string>();
  const unusable = new Map<string, string>();
  let indexOrOffset = false;
  let circular = false;
  for (const v of region) {
    const d = defs[v] as ReferenceDefinition;
    for (const fn of d.funcs) {
      if (!isSupported(fn)) unsupported.add(fn);
      if (VOLATILE.includes(fn)) volatile.add(fn);
      if (fn === 'INDEX' || fn === 'OFFSET') indexOrOffset = true;
    }
    for (const use of d.refs) {
      const target = resolveIndex(defs, use, null);
      if (target >= 0 && !(defs[target] as ReferenceDefinition).usable) {
        const refused = defs[target] as ReferenceDefinition;
        // Names that differ only in letter case count once; the spelling kept is the one that
        // sorts first by UTF-16 code units, whatever order the definitions were met in.
        const kept = unusable.get(lower(refused.name));
        if (kept === undefined || refused.name < kept) unusable.set(lower(refused.name), refused.name);
      }
    }
    if (reachable(defs, [v], false).has(v)) circular = true;
  }
  return {
    name: def.name,
    ownUnusable: false,
    unsupported: [...unsupported].sort(),
    volatile: [...volatile].sort(),
    unusable: [...unusable.keys()].sort().map((k) => unusable.get(k) as string),
    circular,
    indexOrOffset,
  };
}

// Expansions for the names a formula on `formulaSheet` uses directly, ordered by name
// without regard to case, then by scope.
export function referenceExpansions(
  defs: readonly ReferenceDefinition[],
  uses: readonly ReferenceUse[],
  formulaSheet: string,
  isSupported: (functionName: string) => boolean,
): ReferenceExpansion[] {
  const starts = new Set<number>();
  for (const use of uses) {
    const index = resolveIndex(defs, use, formulaSheet);
    if (index >= 0) starts.add(index);
  }
  return [...starts]
    .sort((a, b) => {
      const da = defs[a] as ReferenceDefinition;
      const db = defs[b] as ReferenceDefinition;
      const byName = lower(da.name).localeCompare(lower(db.name), 'en');
      return byName !== 0 ? byName : lower(da.scope ?? '').localeCompare(lower(db.scope ?? ''), 'en');
    })
    .map((index) => expandStart(defs, index, isSupported));
}
