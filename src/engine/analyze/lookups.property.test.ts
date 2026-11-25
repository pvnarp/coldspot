import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatCellAddress, parseCellAddress } from '../../model/address';
import type { Finding } from '../../model/findings';
import type { CellModel, ConstantValue, DefinedNameModel, ErrorLiteral, WorkbookModel } from '../../model/workbook';
import { f, model, num, sheet } from '../../testing/analysisFixtures';
import { analyze } from '../analyze';
import { FormulaEngine } from '../FormulaEngine';
import { loadWorkbook } from '../loadWorkbook';
import { runScenario } from '../scenario';
import { markKey } from './marks';

// Limit: these tests run through Vitest in the container (the session is headless), not in the
// Kiro IDE. They load generated workbooks into the real engine through `loadWorkbook` and `analyze`
// and compare the lookup warnings with a reference written here from requirement 11 and the owner
// decisions of 2026-11-25. The reference does not call `classifyLookup`, `isSortedAscending` or
// `selectLookupVector`: it keeps its own copy of the order rules and reads the keys the generator
// wrote, not what the engine returned. Limits of the generator: text keys are `a`, `B`, `c` and
// `b` (no empty text key), numeric keys are small integers, a computed range holds numbers or
// error values only, and a lookup call is placed with the other arguments of its function in the
// forms listed in the arbitraries below.

type Key =
  | { t: 'num'; v: number }
  | { t: 'text'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'error' }
  | { t: 'empty' };
type Ordered = Exclude<Key, { t: 'error' } | { t: 'empty' }>;

// Reference order (11.14 to 11.16), written from the requirement text.
function rankOf(key: Ordered): number {
  if (key.t === 'num') return 0;
  if (key.t === 'text') return 1;
  return 2;
}
function compareKeys(a: Ordered, b: Ordered): number {
  if (rankOf(a) !== rankOf(b)) return rankOf(a) - rankOf(b);
  if (a.t === 'num' && b.t === 'num') return a.v - b.v;
  if (a.t === 'text' && b.t === 'text') {
    const x = a.v.toLowerCase();
    const y = b.v.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (a.t === 'bool' && b.t === 'bool') return Number(a.v) - Number(b.v);
  return 0;
}
function isOrdered(key: Key): key is Ordered {
  return key.t !== 'error' && key.t !== 'empty';
}
type Direction = 'asc' | 'desc';
function sortedIn(keys: readonly Key[], direction: Direction): boolean {
  if (keys.some((key) => key.t === 'error')) return false;
  const values = keys.filter(isOrdered);
  for (let i = 1; i < values.length; i += 1) {
    const c = compareKeys(values[i - 1] as Ordered, values[i] as Ordered);
    if (direction === 'asc' ? c > 0 : c < 0) return false;
  }
  return true;
}

// What a mode argument holds, as the requirement words it.
type Sem =
  | { k: 'empty' }
  | { k: 'num'; v: number }
  | { k: 'bool'; v: boolean }
  | { k: 'text'; v: string }
  | { k: 'error' }
  | { k: 'rect' };
interface Mode {
  text: string;
  sem: Sem;
}
const num_ = (text: string, v: number): Mode => ({ text, sem: { k: 'num', v } });
const MODES: readonly Mode[] = [
  { text: '', sem: { k: 'empty' } },
  num_('0', 0),
  num_('1', 1),
  num_('-1', -1),
  num_('2', 2),
  num_('-2', -2),
  num_('1-1', 0),
  num_('0-1', -1),
  { text: 'TRUE', sem: { k: 'bool', v: true } },
  { text: 'true', sem: { k: 'bool', v: true } },
  { text: 'FALSE', sem: { k: 'bool', v: false } },
  { text: '""', sem: { k: 'text', v: '' } },
  { text: '"x"', sem: { k: 'text', v: 'x' } },
  { text: '#N/A', sem: { k: 'error' } },
  { text: '$M$1', sem: { k: 'empty' } },
  num_('$M$2', 1),
  num_('$M$3', 0),
  num_('$M$4', -1),
  { text: '$M$5:$N$6', sem: { k: 'rect' } },
  { text: 'M5:N6', sem: { k: 'rect' } },
];

type Fn = 'VLOOKUP' | 'HLOOKUP' | 'MATCH' | 'XLOOKUP' | 'LOOKUP';
const FNS: readonly Fn[] = ['VLOOKUP', 'HLOOKUP', 'MATCH', 'XLOOKUP', 'LOOKUP'];
type Form = 'plain' | 'cells' | 'before' | 'after';
// Where the volatile call goes: the lookup value, the mode, or another argument (the column index
// of VLOOKUP and HLOOKUP, the if_not_found text of XLOOKUP; MATCH and LOOKUP have none, so it goes
// in the lookup value). Design: "in any argument" (PR #30 review round 1, should fix 3). `range` is
// the table or search vector and `returns` the return vector of XLOOKUP, or of LOOKUP when it has
// one, else the lookup value (PR #30 review round 2, should fix 4).
// `via` is how the argument reaches the call: written in it, through a helper cell on the data
// sheet that holds the call, or through a defined name whose definition is the call (owner
// decisions 2026-11-25, "Lookup arguments that read volatile cells" and "Lookup arguments that
// use volatile names"; task 17.15, exception (4); PR #30 review round 2, blocking 1). Round 3
// (should fix 2) added `nameChain`, a name whose definition uses a second name that holds the call,
// and `inside`, a cell of the bare table or return range that holds the call, with no volatile
// text in the formula. A call that reads no return range takes `inside` as `direct`.
interface Volatile {
  where: 'look' | 'mode' | 'other' | 'range' | 'returns';
  expr: string;
  via: 'direct' | 'cell' | 'name' | 'nameChain' | 'inside';
}
interface CallSpec {
  fn: Fn;
  keys: Key[];
  form: Form;
  absolute: boolean;
  orient: 'col' | 'row';
  modeA: Mode | undefined;
  modeB: Mode | undefined;
  extra: boolean;
  volatile: Volatile | undefined;
  // A stable name in the lookup value: a control that a name with no volatile call removes nothing.
  plainName: boolean;
}

function isZeroish(sem: Sem): boolean {
  return sem.k === 'empty' || (sem.k === 'num' && sem.v === 0) || (sem.k === 'bool' && !sem.v);
}

// The order a call requires (11.2, 11.3, 11.10 to 11.13), or null for no check and no warning.
function requiredOrder(spec: CallSpec): Direction | null {
  if (spec.volatile !== undefined) return null; // owner decision 2026-11-25, volatile arguments
  const a = spec.modeA?.sem;
  const b = spec.modeB?.sem;
  switch (spec.fn) {
    case 'LOOKUP':
      return 'asc';
    case 'VLOOKUP':
    case 'HLOOKUP':
      return a === undefined || !isZeroish(a) ? 'asc' : null;
    case 'MATCH':
      if (a === undefined) return 'asc';
      if (isZeroish(a)) return null;
      return a.k === 'num' && a.v < 0 ? 'desc' : 'asc';
    case 'XLOOKUP':
      if (b?.k === 'num' && b.v === 2) return 'asc';
      if (b?.k === 'num' && b.v === -2) return 'desc';
      return null; // a rectangular search_mode is an error value and names no order
  }
}

// ---- Generators ----

const arbNumKey: fc.Arbitrary<Key> = fc.integer({ min: 0, max: 3 }).map((v): Key => ({ t: 'num', v }));
const arbErrorKey: fc.Arbitrary<Key> = fc.constant<Key>({ t: 'error' });
const arbPlainKey: fc.Arbitrary<Key> = fc.oneof(
  { weight: 6, arbitrary: arbNumKey },
  { weight: 2, arbitrary: fc.constantFrom('a', 'B', 'c', 'b').map((v): Key => ({ t: 'text', v })) },
  { weight: 1, arbitrary: fc.boolean().map((v): Key => ({ t: 'bool', v })) },
  { weight: 1, arbitrary: fc.constant<Key>({ t: 'empty' }) },
  { weight: 1, arbitrary: arbErrorKey },
);
const arbComputedKey: fc.Arbitrary<Key> = fc.oneof(
  { weight: 8, arbitrary: arbNumKey },
  { weight: 1, arbitrary: arbErrorKey },
);

// Free lists, and lists that are sorted by construction in either direction, so that both
// verdicts are reached often.
function arbKeys(item: fc.Arbitrary<Key>): fc.Arbitrary<Key[]> {
  const free = fc.array(item, { minLength: 1, maxLength: 5 });
  const sorted = fc.tuple(free, fc.constantFrom<Direction>('asc', 'desc')).map(([keys, direction]) => {
    const kept = keys.filter(isOrdered).sort((a, b) => compareKeys(a, b));
    if (direction === 'desc') kept.reverse();
    const blanks = keys.filter((k) => k.t === 'empty');
    const out: Key[] = [...kept, ...blanks];
    return out.length === 0 ? [{ t: 'empty' } as Key] : out;
  });
  return fc.oneof(free, sorted);
}

const EMPTY_TEXT_MODE: Mode = { text: '""', sem: { k: 'text', v: '' } };
const arbMode: fc.Arbitrary<Mode | undefined> = fc.oneof(
  { weight: 4, arbitrary: fc.option(fc.constantFrom(...MODES), { nil: undefined }) },
  { weight: 1, arbitrary: fc.constant<Mode | undefined>(EMPTY_TEXT_MODE) },
);
const arbVolatile: fc.Arbitrary<Volatile | undefined> = fc.oneof(
  { weight: 6, arbitrary: fc.constant<Volatile | undefined>(undefined) },
  {
    weight: 1,
    arbitrary: fc.record({
      where: fc.constantFrom<Volatile['where']>('look', 'mode', 'other', 'range', 'returns'),
      expr: fc.constantFrom('RAND()', 'rand()', 'RANDBETWEEN(0,1)', 'NOW()', 'TODAY()'),
      via: fc.constantFrom<Volatile['via']>('direct', 'cell', 'name', 'nameChain', 'inside'),
    }),
  },
);
const arbCommon = {
  fn: fc.constantFrom(...FNS),
  absolute: fc.boolean(),
  orient: fc.constantFrom<'col' | 'row'>('col', 'row'),
  modeA: arbMode,
  modeB: arbMode,
  extra: fc.boolean(),
  volatile: arbVolatile,
  plainName: fc.boolean(),
};
const arbCallSpec: fc.Arbitrary<CallSpec> = fc.oneof(
  fc.record({ ...arbCommon, keys: arbKeys(arbPlainKey), form: fc.constant<Form>('plain') }),
  fc.record({
    ...arbCommon,
    keys: arbKeys(arbComputedKey),
    form: fc.constantFrom<Form>('cells', 'before', 'after'),
  }),
);

// ---- Building a workbook from a call spec ----

const DATA_NAMES = ['Data', 'My Data'] as const;
type DataName = (typeof DATA_NAMES)[number];

function constant(address: string, value: ConstantValue): CellModel {
  return { address, kind: 'constant', value };
}
function keyCell(address: string, key: Key): CellModel[] {
  switch (key.t) {
    case 'num':
      return [num(address, key.v)];
    case 'text':
      return [constant(address, { type: 'text', value: key.v })];
    case 'bool':
      return [constant(address, { type: 'boolean', value: key.v })];
    case 'error': {
      const code: ErrorLiteral = '#N/A';
      return [constant(address, { type: 'error', code })];
    }
    case 'empty':
      return [];
  }
}
function sortCells(cells: CellModel[]): CellModel[] {
  const place = (cell: CellModel): number => {
    const at = parseCellAddress(cell.address);
    if (!at.ok) throw new Error('generated address is invalid');
    return at.row * 100 + at.column;
  };
  return [...cells].sort((a, b) => place(a) - place(b));
}
function quoted(name: string): string {
  return name.includes(' ') ? `'${name}'` : name;
}
function dollars(address: string): string {
  return address.replace(/^([A-Z]+)(\d+)$/, (_all, letters: string, row: string) => `$${letters}$${row}`);
}

// Where the cells of call number `index` sit on the data sheet. Lane 0 holds the keys, lane 1 the
// return values and lane 2 the inputs behind computed keys. A column layout uses columns A, D, G
// (lane 2 in J, K, L) and a row layout uses rows 10, 15, 20.
function cellAt(orient: 'col' | 'row', index: number, lane: number, k: number): string {
  if (orient === 'col') return formatCellAddress(lane === 2 ? 10 + index : 1 + index * 3 + lane, k + 1);
  return formatCellAddress(k + 1, 10 + 5 * index + lane);
}

// The helper cell that holds the volatile call of call number `index` when `via` is 'cell':
// column T onward in a column layout, the free fourth row of the call's block in a row layout.
function volatileCellAt(orient: 'col' | 'row', index: number): string {
  return orient === 'col' ? formatCellAddress(20 + index, 1) : formatCellAddress(1, 13 + 5 * index);
}

interface Built {
  name: Fn;
  text: string;
  keys: Key[]; // the values the range holds at load, as the generator wrote them
  order: Direction | null;
  warn: boolean;
  matchEmptyText: boolean;
  volatile: boolean;
  volatileOther: boolean;
  volatileRange: boolean;
  via: Volatile['via'] | undefined;
  plainName: boolean;
  data: CellModel[];
  names: DefinedNameModel[];
  orient: 'col' | 'row';
  index: number;
}

function render(name: string, slots: ReadonlyArray<string | undefined>): string {
  let end = slots.length;
  while (end > 0 && slots[end - 1] === undefined) end -= 1;
  return `${name}(${slots
    .slice(0, end)
    .map((s) => s ?? '')
    .join(',')})`;
}

function buildCall(spec: CallSpec, index: number, dataName: DataName): Built {
  const orient: 'col' | 'row' = spec.fn === 'VLOOKUP' ? 'col' : spec.fn === 'HLOOKUP' ? 'row' : spec.orient;
  const n = spec.keys.length;
  const data: CellModel[] = [];
  for (let k = 0; k < n; k += 1) {
    const key = spec.keys[k] as Key;
    const at = cellAt(orient, index, 0, k);
    if (spec.form === 'cells') {
      data.push(f(at, `${cellAt(orient, index, 2, k)}*2`));
      data.push(...keyCell(cellAt(orient, index, 2, k), key));
    } else {
      data.push(...keyCell(at, key));
    }
    data.push(num(cellAt(orient, index, 1, k), 10 + k));
  }
  const span = (lanes: readonly [number, number]): string => {
    const first = cellAt(orient, index, lanes[0], 0);
    const last = cellAt(orient, index, lanes[1], n - 1);
    const ref = spec.absolute ? `${dollars(first)}:${dollars(last)}` : `${first}:${last}`;
    return `${quoted(dataName)}!${ref}`;
  };
  const operate = (ref: string): string =>
    spec.form === 'before' ? `1*${ref}` : spec.form === 'after' ? `${ref}*1` : ref;
  const table = span([0, 1]);
  const vector = operate(span([0, 0]));
  const returns = span([1, 1]);

  const vol = spec.volatile;
  const hasReturns = spec.fn === 'XLOOKUP' || (spec.fn === 'LOOKUP' && spec.extra);
  const readsReturnLane = hasReturns || spec.fn === 'VLOOKUP' || spec.fn === 'HLOOKUP';
  // The call sits in the first return cell, inside the range the call reads; the text stays plain.
  const inside = vol !== undefined && vol.via === 'inside' && readsReturnLane;
  if (vol !== undefined && inside) {
    const at = cellAt(orient, index, 1, 0);
    const slot = data.findIndex((c) => c.address === at);
    data[slot] = f(at, `10+0*${vol.expr}`);
  }
  // The volatile text of the formula, when the call is reached from the formula's own text.
  const tv = inside ? undefined : vol;
  // The text that stands for the volatile call in an argument: the call, the helper cell or the name.
  const helper = volatileCellAt(orient, index);
  // Not `Vol0`: the engine refuses a name that reads like a column and a row, and the name would
  // then be unusable rather than volatile.
  const volName = `Draw_${index}`;
  const viaName = tv !== undefined && (tv.via === 'name' || tv.via === 'nameChain');
  const volExpr =
    tv === undefined ? '' : tv.via === 'cell' ? `${quoted(dataName)}!${helper}` : viaName ? volName : tv.expr;
  if (tv !== undefined && tv.via === 'cell') data.push(f(helper, tv.expr));
  const names: DefinedNameModel[] = [];
  if (tv !== undefined && tv.via === 'name') names.push({ name: volName, scope: null, reference: tv.expr });
  if (tv !== undefined && tv.via === 'nameChain') {
    names.push({ name: volName, scope: null, reference: `DrawIn_${index}*1` });
    names.push({ name: `DrawIn_${index}`, scope: null, reference: tv.expr });
  }
  const plainName = vol === undefined && spec.plainName;
  if (plainName) names.push({ name: `Plain_${index}`, scope: null, reference: '1' });
  const hasOther = spec.fn === 'VLOOKUP' || spec.fn === 'HLOOKUP' || spec.fn === 'XLOOKUP';
  const inOther = tv !== undefined && tv.where === 'other' && hasOther;
  const inRange = tv !== undefined && tv.where === 'range';
  const inReturns = tv !== undefined && tv.where === 'returns' && hasReturns;
  const inLook =
    tv !== undefined && !inOther && !inRange && !inReturns && (tv.where !== 'mode' || modeSlotCount(spec) === 0);
  const volatileRef = (ref: string, on: boolean): string => (tv !== undefined && on ? `${ref}+0*${volExpr}` : ref);
  const look = tv !== undefined && inLook ? `${volExpr}*0+2` : plainName ? `Plain_${index}*0+2` : '2';
  const column = tv !== undefined && inOther ? `2+0*${volExpr}` : '2';
  const notFound = tv !== undefined && inOther ? `IF(${volExpr}*0<2,"nf","nf")` : '"nf"';
  const volatileMode = (mode: Mode | undefined): boolean =>
    tv !== undefined && !inLook && !inOther && !inRange && !inReturns && mode !== undefined && mode.text !== '';
  const wrap = (mode: Mode | undefined): string | undefined => {
    if (mode === undefined) return undefined;
    if (!volatileMode(mode)) return mode.text;
    return `IF(${volExpr}*0<2,${mode.text},${mode.text})`;
  };
  const a = wrap(spec.modeA);
  const b = wrap(spec.modeB);

  let text: string;
  switch (spec.fn) {
    case 'VLOOKUP':
    case 'HLOOKUP':
      text = render(spec.fn, [look, volatileRef(operate(table), inRange), column, a]);
      break;
    case 'MATCH':
      text = render('MATCH', [look, volatileRef(vector, inRange), a]);
      break;
    case 'XLOOKUP':
      text = render('XLOOKUP', [
        look,
        volatileRef(vector, inRange),
        volatileRef(returns, inReturns),
        a === undefined && b === undefined && !inOther ? undefined : notFound,
        a,
        b,
      ]);
      break;
    case 'LOOKUP':
      text = render('LOOKUP', [look, volatileRef(vector, inRange), spec.extra ? volatileRef(returns, inReturns) : undefined]);
      break;
  }

  const order = requiredOrder(spec);
  // The values the engine holds for a computed range are twice the numbers of the input cells.
  const keys: Key[] = spec.form === 'cells' ? spec.keys.map((k) => (k.t === 'num' ? { t: 'num', v: 2 * k.v } : k)) : spec.keys;
  return {
    name: spec.fn,
    text,
    keys,
    order,
    warn: order !== null && !sortedIn(keys, order),
    // 11.18: the mark is skipped only when the mode itself holds the volatile call (design, "MATCH
    // with an empty-text match type"); a volatile lookup value beside an empty-text mode keeps it.
    matchEmptyText:
      spec.fn === 'MATCH' && spec.modeA?.sem.k === 'text' && spec.modeA.sem.v === '' && !volatileMode(spec.modeA),
    volatile: vol !== undefined,
    volatileOther: inOther,
    volatileRange: inRange || inReturns,
    via: inside ? 'inside' : vol?.via === 'inside' ? 'direct' : vol?.via,
    plainName,
    data,
    names,
    orient,
    index,
  };
}

// The number of non-empty mode slots that the function reads. A volatile call with none puts the
// volatile function in the lookup value.
function modeSlotCount(spec: CallSpec): number {
  const read =
    spec.fn === 'LOOKUP' ? [] : spec.fn === 'XLOOKUP' ? [spec.modeA, spec.modeB] : [spec.modeA];
  return read.filter((m) => m !== undefined && m.text !== '').length;
}

type TopLeft = 'zero' | 'one' | 'empty' | 'emptyText';
interface Case {
  m: WorkbookModel;
  formula: string;
  calls: Built[];
  dataName: DataName;
}

function helperCells(topLeft: TopLeft): CellModel[] {
  const cells: CellModel[] = [num('M2', 1), num('M3', 0), num('M4', -1)];
  if (topLeft === 'zero') cells.push(num('M5', 0));
  if (topLeft === 'one') cells.push(num('M5', 1));
  if (topLeft === 'emptyText') cells.push(f('M5', '""'));
  cells.push(num('N5', 5), num('M6', 5), num('N6', 5));
  return cells;
}

function buildCase(specs: readonly CallSpec[], dataName: DataName, topLeft: TopLeft): Case {
  const calls = specs.map((spec, index) => buildCall(spec, index, dataName));
  const formula = calls.map((c) => c.text).join('+');
  const m = model(
    [
      sheet('S', sortCells([f('A1', formula), ...helperCells(topLeft)])),
      sheet(dataName, sortCells(calls.flatMap((c) => c.data))),
    ],
    calls.flatMap((c) => c.names),
  );
  return { m, formula, calls, dataName };
}

function listOf(names: readonly string[]): string {
  if (names.length === 1) return names[0] as string;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// The Findings that the reference expects: none, or one for cell S!A1 with its exact text (11.5).
function expectedFindings(c: Case): Finding[] {
  const names = [...new Set(c.calls.filter((x) => x.warn).map((x) => x.name))].sort();
  if (names.length === 0) return [];
  const message =
    names.length === 1
      ? `The result of this ${listOf(names)} lookup depends on the order of the data, so a person should check it.`
      : `The results of these ${listOf(names)} lookups depend on the order of the data, so a person should check them.`;
  return [
    { kind: 'lookupWarning', cell: { sheet: 'S', address: 'A1' }, formula: c.formula, functions: names, message },
  ];
}

function lookupFindingsOf(findings: readonly Finding[]): Finding[] {
  return findings.filter((x) => x.kind === 'lookupWarning');
}

interface Analyzed {
  lookups: Finding[];
  reasonTypes: string[];
}
function analyzeCase(m: WorkbookModel, address = 'A1'): Analyzed {
  const loaded = loadWorkbook(m);
  try {
    const result = analyze(loaded, m);
    return {
      lookups: lookupFindingsOf(result.findings),
      reasonTypes: (result.marks.get(markKey('S', address)) ?? []).map((r) => r.type),
    };
  } finally {
    loaded.engine.destroy();
  }
}

const arbTopLeft = fc.constantFrom<TopLeft>('zero', 'one', 'empty', 'emptyText');
const arbCase: fc.Arbitrary<Case> = fc
  .tuple(
    fc.array(arbCallSpec, { minLength: 1, maxLength: 3 }),
    fc.constantFrom<DataName>(...DATA_NAMES),
    arbTopLeft,
  )
  .map(([specs, dataName, topLeft]) => buildCase(specs, dataName, topLeft));

// Cases that meet every coverage floor of check 1 on their own, so the floors do not depend on the
// run's seed (PR #30 review round 1, should fix 8: 2 of 20 random runs failed a floor). They are
// picked from a fixed-seed sample of the same generator and run as fast-check examples beside the
// random cases. A floor this sample cannot meet throws, so a generator change cannot hide one.
function guaranteedCases(): [Case][] {
  const specs = fc.sample(arbCallSpec, { seed: 23, numRuns: 6000 });
  const single = specs.map((spec) => ({ spec, built: buildCall(spec, 0, 'Data') }));
  const picked: CallSpec[][] = [];
  const pick = (what: string, count: number, test: (b: Built) => boolean): CallSpec[] => {
    const found = single.filter((s) => test(s.built)).slice(0, count).map((s) => s.spec);
    if (found.length < count) throw new Error(`the fixed sample has too few cases for ${what}`);
    return found;
  };
  for (const name of FNS) for (const spec of pick(name, 1, (b) => b.warn && b.name === name)) picked.push([spec]);
  const floors: [string, number, (b: Built) => boolean][] = [
    ['warned', 21, (b) => b.warn],
    ['clean', 21, (b) => !b.warn],
    ['computedWarned', 6, (b) => b.text.includes('*') && !b.volatile && b.warn],
    ['computedClean', 6, (b) => b.text.includes('*') && !b.volatile && !b.warn],
    ['volatileSkipped', 6, (b) => b.volatile],
    ['volatileOther', 1, (b) => b.volatileOther],
    ['volatileRange', 2, (b) => b.volatileRange],
    ['volatileCell', 2, (b) => b.via === 'cell'],
    ['volatileName', 2, (b) => b.via === 'name'],
    ['volatileNameChain', 2, (b) => b.via === 'nameChain'],
    ['volatileInside', 2, (b) => b.via === 'inside'],
    ['plainNameWarned', 2, (b) => b.plainName && b.warn],
    ['volatileCellMode', 1, (b) => b.via === 'cell' && b.name === 'MATCH' && /,IF\(/.test(b.text)],
    ['rectWarned', 3, (b) => /\$?M\$?5:\$?N\$?6/.test(b.text) && b.warn],
    ['xlookupRectSearch', 3, (b) => b.name === 'XLOOKUP' && /M\$?5:\$?N\$?6/.test(b.text)],
    ['lookupFn', 4, (b) => b.warn && b.name === 'LOOKUP'],
    ['matchEmptyText', 2, (b) => b.matchEmptyText && b.warn],
    ['descending', 4, (b) => b.warn && b.order === 'desc'],
    ['sortedButExact', 6, (b) => b.order === null && !b.volatile && sortedIn(b.keys, 'asc') === false],
  ];
  for (const [what, count, test] of floors) for (const spec of pick(what, count, test)) picked.push([spec]);
  // A MATCH with an empty-text mode beside a volatile call, and multi-call cells.
  const [emptyText] = pick('emptyText', 1, (b) => b.matchEmptyText && !b.volatile);
  const volatileSpecs = pick('volatile', 21, (b) => b.volatile);
  picked.push([emptyText as CallSpec, volatileSpecs[0] as CallSpec]);
  for (let i = 1; i < 21; i += 1) picked.push([specs[i] as CallSpec, volatileSpecs[i] as CallSpec]);
  return picked.map((group, i) => [buildCase(group, DATA_NAMES[i % 2] as DataName, 'empty')]);
}

const GUARANTEED = guaranteedCases();

// Check 2 of Property 23: one scenario run that writes a cell under a computed range.
type Run = [CallSpec, DataName, number, number];
const arbRun: fc.Arbitrary<Run> = fc.tuple(
  arbCallSpec.filter((s) => s.form === 'cells' && s.volatile === undefined && s.keys.some((k) => k.t === 'num')),
  fc.constantFrom<DataName>(...DATA_NAMES),
  fc.nat(),
  fc.integer({ min: -3, max: 9 }),
);

// The index of the key the run writes: one of the numeric keys.
function runKey([spec, , pick]: Run): number {
  const numeric = spec.keys.flatMap((k, i) => (k.t === 'num' ? [i] : []));
  return numeric[pick % numeric.length] as number;
}

// True when the run's write would change the sorted verdict of an approximate call.
function flipsVerdict(run: Run): boolean {
  const built = buildCase([run[0]], run[1], 'zero').calls[0] as Built;
  const k = runKey(run);
  const changed = built.keys.map((key, i) => (i === k ? ({ t: 'num', v: 2 * run[3] } as Key) : key));
  return built.order !== null && sortedIn(changed, built.order) !== sortedIn(built.keys, built.order);
}

// Runs that change the verdict, so the `flipped` floor of check 2 does not depend on the seed (PR
// #30 review round 2, should fix 5). Picked from a fixed-seed sample of `arbRun`; too few throws.
function guaranteedRuns(): [Run][] {
  const found = fc.sample(arbRun, { seed: 23, numRuns: 2000 }).filter(flipsVerdict).slice(0, 6);
  if (found.length < 6) throw new Error('the fixed sample has too few runs that change the verdict');
  return found.map((run) => [run]);
}

const GUARANTEED_RUNS = guaranteedRuns();

describe('Property 23: lookup warnings', () => {
  // Feature: workbook-import-formula-runner, Property 23: A warning exists exactly for an approximate lookup on a mis-sorted range
  it('a lookupWarning exists exactly for an approximate call whose load-time range is mis-sorted, and runs leave it unchanged', () => {
    const tally = {
      warned: 0,
      clean: 0,
      computedWarned: 0,
      computedClean: 0,
      volatileSkipped: 0,
      volatileOther: 0,
      volatileRange: 0,
      volatileCell: 0,
      volatileName: 0,
      volatileNameChain: 0,
      volatileInside: 0,
      plainNameWarned: 0,
      emptyTextBesideVolatile: 0,
      rectWarned: 0,
      xlookupRectSearch: 0,
      lookupFn: 0,
      matchEmptyText: 0,
      descending: 0,
      multiCall: 0,
      sortedButExact: 0,
      flipped: 0,
      ran: 0,
      names: new Set<string>(),
    };

    // Check 1: the warnings of a whole workbook, with exact Findings and the 11.18 mark.
    fc.assert(
      fc.property(arbCase, (c) => {
        const found = analyzeCase(c.m);
        expect(found.lookups).toEqual(expectedFindings(c));
        // 11.18 and the rectangular-mode decision: the mark is for a text value of zero length
        // only, whatever the top-left cell of a rectangle holds, and a volatile call elsewhere in the
        // cell does not remove it (PR #30 review round 1, should fix 3).
        expect(found.reasonTypes.includes('matchEmptyText')).toBe(c.calls.some((x) => x.matchEmptyText));
        if (c.calls.some((x) => x.matchEmptyText) && c.calls.some((x) => x.volatile)) tally.emptyTextBesideVolatile += 1;
        for (const call of c.calls) {
          const spec = call;
          if (spec.warn) {
            tally.warned += 1;
            tally.names.add(spec.name);
            if (spec.order === 'desc') tally.descending += 1;
            if (spec.name === 'LOOKUP') tally.lookupFn += 1;
          } else {
            tally.clean += 1;
          }
          if (spec.volatile) tally.volatileSkipped += 1;
          if (spec.volatileOther) tally.volatileOther += 1;
          if (spec.volatileRange) tally.volatileRange += 1;
          if (spec.via === 'cell') tally.volatileCell += 1;
          if (spec.via === 'name') tally.volatileName += 1;
          if (spec.via === 'nameChain') tally.volatileNameChain += 1;
          if (spec.via === 'inside') tally.volatileInside += 1;
          if (spec.plainName && spec.warn) tally.plainNameWarned += 1;
          if (spec.matchEmptyText && spec.warn) tally.matchEmptyText += 1;
          if (spec.order === null && !spec.volatile && sortedIn(spec.keys, 'asc') === false) tally.sortedButExact += 1;
        }
        if (c.calls.length > 1) tally.multiCall += 1;
        for (const call of c.calls) {
          if (call.text.includes('*') && !call.volatile) {
            if (call.warn) tally.computedWarned += 1;
            else tally.computedClean += 1;
          }
          if (/\$?M\$?5:\$?N\$?6/.test(call.text) && call.warn) tally.rectWarned += 1;
          if (call.name === 'XLOOKUP' && /M\$?5:\$?N\$?6/.test(call.text)) tally.xlookupRectSearch += 1;
        }
      }),
      // Examples count toward numRuns, so the random cases keep their 300 runs.
      { numRuns: GUARANTEED.length + 300, examples: GUARANTEED },
    );

    // Coverage of the generator: every case the property claims is reached.
    expect(tally.warned).toBeGreaterThan(20);
    expect(tally.clean).toBeGreaterThan(20);
    expect(tally.computedWarned).toBeGreaterThan(5);
    expect(tally.computedClean).toBeGreaterThan(5);
    expect(tally.volatileSkipped).toBeGreaterThan(5);
    expect(tally.volatileOther).toBeGreaterThan(0);
    expect(tally.volatileRange).toBeGreaterThan(1);
    expect(tally.volatileCell).toBeGreaterThan(1);
    expect(tally.volatileName).toBeGreaterThan(1);
    expect(tally.volatileNameChain).toBeGreaterThan(1);
    expect(tally.volatileInside).toBeGreaterThan(1);
    expect(tally.plainNameWarned).toBeGreaterThan(1);
    expect(tally.emptyTextBesideVolatile).toBeGreaterThan(0);
    expect(tally.rectWarned).toBeGreaterThan(2);
    expect(tally.xlookupRectSearch).toBeGreaterThan(2);
    expect(tally.lookupFn).toBeGreaterThan(3);
    expect(tally.matchEmptyText).toBeGreaterThan(1);
    expect(tally.descending).toBeGreaterThan(3);
    expect(tally.multiCall).toBeGreaterThan(20);
    expect(tally.sortedButExact).toBeGreaterThan(5);
    expect([...tally.names].sort()).toEqual(['HLOOKUP', 'LOOKUP', 'MATCH', 'VLOOKUP', 'XLOOKUP']);

    // Check 2: a scenario run that changes a computed range leaves the Findings as they were, and
    // a fresh load is the reference for them.
    fc.assert(
      fc.property(arbRun, (run) => {
        const [spec, dataName, , value] = run;
        const c = buildCase([spec], dataName, 'zero');
        const built = c.calls[0] as Built;
        const k = runKey(run);
        const loaded = loadWorkbook(c.m);
        const fresh = loadWorkbook(c.m);
        try {
          const analysis = analyze(loaded, c.m);
          const before = structuredClone(analysis.findings);
          expect(lookupFindingsOf(before)).toEqual(expectedFindings(c));
          const outcome = runScenario(loaded, analysis.marks, {
            inputs: [{ sheet: dataName, address: cellAt(built.orient, 0, 2, k), value }],
            outputs: [{ sheet: dataName, address: cellAt(built.orient, 0, 0, k) }],
          });
          // The run really changed the computed range.
          expect(outcome.results).toEqual([{ kind: 'value', value: 2 * value }]);
          expect(analysis.findings).toEqual(before);
          expect(analyze(fresh, c.m).findings).toEqual(before);
          if (flipsVerdict(run)) tally.flipped += 1;
          tally.ran += 1;
        } finally {
          loaded.engine.destroy();
          fresh.engine.destroy();
        }
      }),
      // Examples count toward numRuns, so the random runs keep their 150.
      { numRuns: GUARANTEED_RUNS.length + 150, examples: GUARANTEED_RUNS },
    );
    expect(tally.ran).toBeGreaterThan(50);
    // Runs whose inputs would change the verdict were reached, and the Findings stayed as at load.
    expect(tally.flipped).toBeGreaterThan(5);
  }, 300000);
});

describe('lookup warnings: named examples of the owner decisions', () => {
  // The formula cell B1 over a data sheet that holds the unsorted keys 3, 1, 2.
  function warnedFormula(formula: string, dataName: string): string[] {
    const m = model([
      sheet('S', [f('B1', formula)]),
      sheet(dataName, [num('A1', 3), num('A2', 1), num('A3', 2)]),
    ]);
    return analyzeCase(m).lookups.map((x) => (x.kind === 'lookupWarning' ? x.cell.address : ''));
  }

  // PR #30 review round 3, should fix 2: a volatile cell inside a bare return range.
  it('volatile return cell: XLOOKUP(2,A1:A3,B1:B3,,0,2) over keys 3, 1, 2 has no warning with B2 = 10+0*RAND(), and warns with B2 = 10', () => {
    const keys = [num('A1', 3), num('A2', 1), num('A3', 2), num('B1', 10), num('B3', 12)];
    const call = f('C1', 'XLOOKUP(2,A1:A3,B1:B3,,0,2)');
    expect(analyzeCase(model([sheet('S', [...keys, f('B2', '10+0*RAND()'), call])]), 'C1').lookups).toEqual([]);
    expect(analyzeCase(model([sheet('S', [...keys, num('B2', 10), call])]), 'C1').lookups).toHaveLength(1);
  });

  // Task 17.15, exception (1): a volatile call in a range argument removes the warning too.
  it('volatile range argument: MATCH(2,A1:A3+0*RAND(),1) over keys 3, 1, 2 has no warning, and the same expression without RAND() warns', () => {
    const keys = [num('A1', 3), num('A2', 1), num('A3', 2)];
    expect(analyzeCase(model([sheet('S', [...keys, f('B1', 'MATCH(2,A1:A3+0*RAND(),1)')])]), 'B1').lookups).toEqual([]);
    expect(analyzeCase(model([sheet('S', [...keys, f('B1', 'MATCH(2,A1:A3+0,1)')])]), 'B1').lookups).toHaveLength(1);
  });

  it('volatile argument: MATCH(RAND()*0+2,$A$1:$A$3,1) over unsorted keys has no warning, and the control warns', () => {
    const m = model([
      sheet('S', [
        num('A1', 3),
        num('A2', 1),
        num('A3', 2),
        f('B1', 'MATCH(RAND()*0+2,$A$1:$A$3,1)'),
        f('B2', 'MATCH(2,$A$1:$A$3,1)'),
      ]),
    ]);
    expect(analyzeCase(m).lookups.map((x) => (x.kind === 'lookupWarning' ? x.cell.address : ''))).toEqual(['B2']);
  });

  it('computed range: an operator before or after a sheet-qualified range is judged on the array, with a quoted sheet name too', () => {
    const cases: Array<[string, string]> = [
      ['1*Data!A1:A3', 'Data'],
      ['Data!A1:A3*1', 'Data'],
      ["1*'My Data'!A1:A3", 'My Data'],
    ];
    for (const [range, dataName] of cases) {
      const formula = `MATCH(2,${range},1)`;
      expect(warnedFormula(formula, dataName)).toEqual(['B1']);
      const sortedSheet = model([
        sheet('S', [f('B1', formula)]),
        sheet(dataName, [num('A1', 1), num('A2', 2), num('A3', 3)]),
      ]);
      expect(analyzeCase(sortedSheet).lookups).toEqual([]);
    }
  });

  it('rectangular XLOOKUP search_mode: match_mode 1 makes it approximate and it still has no warning', () => {
    const m = model([
      sheet('S', [
        num('A1', 3),
        num('A2', 1),
        num('A3', 2),
        num('B1', 5),
        num('B2', 6),
        num('B3', 7),
        num('H2', 0),
        num('H3', 0),
        num('I2', 0),
        num('I3', 0),
        f('D1', 'XLOOKUP(2,A1:A3,B1:B3,,1,H2:I3)'),
        f('D2', 'XLOOKUP(2,A1:A3,B1:B3,,1,2)'),
      ]),
    ]);
    expect(analyzeCase(m).lookups.map((x) => (x.kind === 'lookupWarning' ? x.cell.address : ''))).toEqual(['D2']);
  });

  it('rectangular MATCH mode: warns over unsorted keys whatever the top-left cell holds, and gives no matchEmptyText mark', () => {
    for (const topLeft of [num('H2', 0), num('H2', 1), f('H2', '""')]) {
      const m = model([
        sheet('S', [
          num('A1', 3),
          num('A2', 1),
          num('A3', 2),
          f('C1', 'MATCH(2,A1:A3,H2:I3)'),
          topLeft,
          num('I2', 0),
          num('H3', 0),
          num('I3', 0),
        ]),
      ]);
      const found = analyzeCase(m, 'C1');
      expect(found.lookups).toHaveLength(1);
      expect(found.reasonTypes.includes('matchEmptyText')).toBe(false);
    }
  });
});

describe('computed lookup range (11.9, 11.8)', () => {
  function build(inputs: number[]): WorkbookModel {
    return model([
      sheet('S', [
        f('A1', 'B1*2'),
        num('B1', inputs[0] as number),
        num('C1', 10),
        f('A2', 'B2*2'),
        num('B2', inputs[1] as number),
        num('C2', 20),
        f('A3', 'B3*2'),
        num('B3', inputs[2] as number),
        num('C3', 30),
        f('E1', 'VLOOKUP(4,A1:C3,3)'),
      ]),
    ]);
  }
  const warning = (formula: string): Finding => ({
    kind: 'lookupWarning',
    cell: { sheet: 'S', address: 'E1' },
    formula,
    functions: ['VLOOKUP'],
    message:
      'The result of this VLOOKUP lookup depends on the order of the data, so a person should check it.',
  });

  function runAfter(inputs: number[], assigned: number[]): { before: Finding[]; after: Finding[]; fresh: Finding[]; values: unknown } {
    const m = build(inputs);
    const loaded = loadWorkbook(m);
    const reference = loadWorkbook(m);
    try {
      const analysis = analyze(loaded, m);
      const before = structuredClone(analysis.findings);
      const outcome = runScenario(loaded, analysis.marks, {
        inputs: assigned.map((value, i) => ({ sheet: 'S', address: `B${i + 1}`, value })),
        outputs: [1, 2, 3].map((row) => ({ sheet: 'S', address: `A${row}` })),
      });
      return {
        before,
        after: analysis.findings,
        fresh: analyze(reference, m).findings,
        values: outcome.results,
      };
    } finally {
      loaded.engine.destroy();
      reference.engine.destroy();
    }
  }

  // Through the facade, the way the worker host loads and runs (PR #32 review round 1, should
  // fix 2): the Findings come only from the load, and a run must not analyze the workbook again.
  function facadeRunAfter(
    inputs: number[],
    assigned: number[],
  ): { findings: Finding[]; unchanged: boolean; analyses: number; values: unknown } {
    let analyses = 0;
    const engine = new FormulaEngine({
      analyze: (loaded, m) => {
        analyses += 1;
        return analyze(loaded, m);
      },
    });
    const outcome = engine.load(build(inputs));
    if (outcome.status !== 'loaded') throw new Error('expected loaded');
    const before = structuredClone(outcome.findings);
    const ran = engine.run({
      inputs: assigned.map((value, i) => ({ sheet: 'S', address: `B${i + 1}`, value })),
      outputs: [1, 2, 3].map((row) => ({ sheet: 'S', address: `A${row}` })),
    });
    return {
      findings: before,
      unchanged: JSON.stringify(outcome.findings) === JSON.stringify(before),
      analyses,
      values: ran.results,
    };
  }

  it('through the facade, a run that unsorts a sorted range analyzes nothing again and changes no Finding', () => {
    const r = facadeRunAfter([1, 2, 3], [9, 0, -5]);
    expect(r.values).toEqual([
      { kind: 'value', value: 18 },
      { kind: 'value', value: 0 },
      { kind: 'value', value: -10 },
    ]);
    expect(r.findings).toEqual([]);
    expect(r.unchanged).toBe(true);
    expect(r.analyses).toBe(1);
  });

  it('through the facade, a run that sorts an unsorted range keeps the load-time warning and analyzes nothing again', () => {
    const r = facadeRunAfter([3, 1, 2], [1, 2, 3]);
    expect(r.values).toEqual([
      { kind: 'value', value: 2 },
      { kind: 'value', value: 4 },
      { kind: 'value', value: 6 },
    ]);
    expect(r.findings).toEqual([warning('VLOOKUP(4,A1:C3,3)')]);
    expect(r.unchanged).toBe(true);
    expect(r.analyses).toBe(1);
  });

  it('case one: sorted at load gives no warning, and a run that unsorts the range leaves the Findings unchanged', () => {
    const r = runAfter([1, 2, 3], [9, 0, -5]);
    expect(r.values).toEqual([
      { kind: 'value', value: 18 },
      { kind: 'value', value: 0 },
      { kind: 'value', value: -10 },
    ]);
    expect(r.before).toEqual([]);
    expect(r.after).toEqual([]);
    expect(r.fresh).toEqual([]);
  });

  it('case two: unsorted at load gives the warning, and a run that sorts the range leaves it in place', () => {
    const r = runAfter([3, 1, 2], [1, 2, 3]);
    expect(r.values).toEqual([
      { kind: 'value', value: 2 },
      { kind: 'value', value: 4 },
      { kind: 'value', value: 6 },
    ]);
    const expected = [warning('VLOOKUP(4,A1:C3,3)')];
    expect(r.before).toEqual(expected);
    expect(r.after).toEqual(expected);
    expect(r.fresh).toEqual(expected);
  });
});
