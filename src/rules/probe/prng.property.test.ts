/**
 * Feature: rules-check, Property 10: The seeded generator is deterministic and in range
 * Validates: Requirements 7.4
 *
 * The oracles are written here: replay equality of two generators built from one seed, every
 * change of one rule parameter (and of workbook values only, which keep the seed), an independent
 * sfc32 with Decision R7's nextBelow, and the range check [0, n). Limit: two different
 * rules could in principle share a seed (a 128 bit hash collision); the test treats that as
 * impossible in practice, so a failure there would show as a differing-seed failure.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbBinding } from '../../testing/arbRules';
import type { ResolvedBinding, ResolvedCell, ResolvedInput, ResolvedProbe } from '../types';
import { makeRng, type Seed, seedFromRule } from './prng';

const arbSeed: fc.Arbitrary<Seed> = fc.tuple(
  fc.integer({ min: 0, max: 0xffffffff }),
  fc.integer({ min: 0, max: 0xffffffff }),
  fc.integer({ min: 0, max: 0xffffffff }),
  fc.integer({ min: 0, max: 0xffffffff }),
);

const arbBound: fc.Arbitrary<bigint> = fc.oneof(
  fc.bigInt({ min: 1n, max: 64n }),
  fc.bigInt({ min: 1n, max: 2n ** 200n }),
  fc.integer({ min: 0, max: 200 }).map((k) => 2n ** BigInt(k)),
  // Next to a power of two, where the word count steps (PR #58 review round 1, should fix 1).
  fc.tuple(fc.integer({ min: 1, max: 200 }), fc.constantFrom(-1n, 1n)).map(([k, d]) => 2n ** BigInt(k) + d),
);

type Cell = ResolvedCell;
type Probe = ResolvedProbe;

// The cells of a binding that may move one by one. Block cells move only with their block.
function looseCells(b: ResolvedBinding): Cell[] {
  switch (b.kind) {
    case 'resort':
      return [b.watched];
    case 'offsetting':
      return [b.watched, b.base.cell, b.refund, b.rebooking];
    case 'direction':
      return [b.input.cell, b.watched];
    case 'bounds':
      return [b.watched, ...b.inputs.map((i) => i.cell)];
    case 'totals':
      return [b.total, ...b.rows, ...b.inputs.map((i) => i.cell)];
  }
}

function allCells(b: ResolvedBinding): Cell[] {
  return b.kind === 'resort' ? [...looseCells(b), ...b.block.cells] : looseCells(b);
}

function probesOf(b: ResolvedBinding): Probe[] {
  switch (b.kind) {
    case 'resort':
      return [];
    case 'offsetting':
      return [b.base.probe, b.refundAmount];
    case 'direction':
      return [b.input.probe];
    case 'bounds':
    case 'totals':
      return b.inputs.map((i) => i.probe);
  }
}

const cellId = (c: Cell): string => `${c.sheet.toLowerCase()}!${c.address}`;

// A sheet name whose key no cell of the rule uses, so one sheet keeps one spelling (PR #58 review
// round 2, should fix 1).
function freshSheet(b: ResolvedBinding): string {
  const keys = new Set(allCells(b).map((c) => c.sheet.toLowerCase()));
  if (b.kind === 'resort') keys.add(b.block.sheet.toLowerCase());
  let n = 1;
  while (keys.has(`moved${String(n)}`)) n += 1;
  return `Moved${String(n)}`;
}

function columnOf(address: string): number {
  const letters = /^([A-Z]+)/.exec(address)?.[1] ?? 'A';
  return [...letters].reduce((sum, ch) => sum * 26 + ch.charCodeAt(0) - 64, 0);
}

function rightOne(address: string): string {
  const m = /^([A-Z]+)(\d+)$/.exec(address);
  if (m === null) throw new Error(`not an address: ${address}`);
  let n = columnOf(address) + 1;
  let letters = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    letters = String.fromCharCode(65 + r) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return `${letters}${m[2] ?? ''}`;
}

function downOne(address: string): string {
  const m = /^([A-Z]+)(\d+)$/.exec(address);
  if (m === null) throw new Error(`not an address: ${address}`);
  return `${m[1] ?? ''}${String(Number(m[2]) + 1)}`;
}

// Every change of one rule parameter that keeps a rule the validator could give: a cell moved to
// another sheet key or row (onto no other cell of the rule), a probe range or a limit changed with
// min <= max and resolution above 0, two inputs or two rows swapped, and a Sort_Block moved whole
// (PR #58 review round 1, blocking 1). Each is a fresh copy of `b`.
function ruleChanges(b: ResolvedBinding): { what: string; changed: ResolvedBinding }[] {
  const out: { what: string; changed: ResolvedBinding }[] = [];
  const add = (what: string, edit: (copy: ResolvedBinding) => boolean): void => {
    const copy = structuredClone(b);
    if (edit(copy)) out.push({ what, changed: copy });
  };
  const taken = (copy: ResolvedBinding, moved: Cell): boolean => allCells(copy).filter((c) => cellId(c) === cellId(moved)).length > 1;
  looseCells(b).forEach((_c, i) => {
    add(`cell ${String(i)} to another sheet`, (copy) => {
      const cell = looseCells(copy)[i]!;
      cell.sheet = freshSheet(b);
      return !taken(copy, cell);
    });
    add(`cell ${String(i)} down a row`, (copy) => {
      const cell = looseCells(copy)[i]!;
      cell.address = downOne(cell.address);
      return !taken(copy, cell);
    });
  });
  probesOf(b).forEach((probe, i) => {
    add(`probe ${String(i)} max up`, (copy) => {
      const p = probesOf(copy)[i]!;
      const next = p.max + p.resolution;
      if (next === p.max || !Number.isFinite(next)) return false;
      p.max = next;
      return true;
    });
    add(`probe ${String(i)} min down`, (copy) => {
      const p = probesOf(copy)[i]!;
      const next = p.min - p.resolution;
      // A refund amount stays at 0 or above.
      const floor = copy.kind === 'offsetting' && p === copy.refundAmount ? 0 : -Infinity;
      if (next === p.min || next < floor || !Number.isFinite(next)) return false;
      p.min = next;
      return true;
    });
    add(`probe ${String(i)} resolution doubled`, (copy) => {
      const p = probesOf(copy)[i]!;
      const next = p.resolution * 2;
      if (!Number.isFinite(next)) return false;
      p.resolution = next;
      return true;
    });
    void probe;
  });
  if (b.kind === 'bounds') {
    add('lower down', (copy) => {
      if (copy.kind !== 'bounds') return false;
      const next = copy.lower - 1;
      if (next === copy.lower) return false;
      copy.lower = next;
      return true;
    });
    add('upper up', (copy) => {
      if (copy.kind !== 'bounds') return false;
      const next = copy.upper + 1;
      if (next === copy.upper) return false;
      copy.upper = next;
      return true;
    });
  }
  if ((b.kind === 'bounds' || b.kind === 'totals') && b.inputs.length > 1) {
    add('first two inputs swapped', (copy) => {
      if (copy.kind !== 'bounds' && copy.kind !== 'totals') return false;
      const [first, second] = copy.inputs;
      if (first === undefined || second === undefined) return false;
      copy.inputs[0] = second;
      copy.inputs[1] = first;
      return true;
    });
  }
  if (b.kind === 'totals' && b.rows.length > 1) {
    add('first two rows swapped', (copy) => {
      if (copy.kind !== 'totals') return false;
      const [first, second] = copy.rows;
      if (first === undefined || second === undefined) return false;
      copy.rows[0] = second;
      copy.rows[1] = first;
      return true;
    });
  }
  if (b.kind === 'resort') {
    add('block to another sheet', (copy) => {
      if (copy.kind !== 'resort') return false;
      copy.block.sheet = freshSheet(b);
      for (const c of copy.block.cells) c.sheet = copy.block.sheet;
      return !copy.block.cells.some((c) => cellId(c) === cellId(copy.watched));
    });
    // The same origin, one column wider: corner, size, cells and loads change together (PR #58
    // review round 2, blocking 3).
    add('block one column wider', (copy) => {
      if (copy.kind !== 'resort') return false;
      const { block } = copy;
      const cells: Cell[] = [];
      const loads: typeof block.loads = [];
      for (let r = 0; r < block.rows; r += 1) {
        const row = block.cells.slice(r * block.cols, (r + 1) * block.cols);
        const last = row[row.length - 1];
        if (last === undefined) return false;
        cells.push(...row, { sheet: block.sheet, address: rightOne(last.address) });
        loads.push(...block.loads.slice(r * block.cols, (r + 1) * block.cols), { type: 'number', value: 0 });
      }
      block.cols += 1;
      block.cells = cells;
      block.loads = loads;
      block.bottomRight = rightOne(block.bottomRight);
      return !cells.some((c) => cellId(c) === cellId(copy.watched));
    });
    add('block down a row', (copy) => {
      if (copy.kind !== 'resort') return false;
      copy.block.topLeft = downOne(copy.block.topLeft);
      copy.block.bottomRight = downOne(copy.block.bottomRight);
      for (const c of copy.block.cells) c.address = downOne(c.address);
      return !copy.block.cells.some((c) => cellId(c) === cellId(copy.watched));
    });
  }
  return out;
}

// Every change of workbook values only: loads, the Sort_Block's loads, the refund and rebooking
// loads, a Load_Derived_Amount gained, lost or changed, and every sheet name in another letter case
// (PR #58 review round 1, blocking 2). Each is a fresh copy of `b`.
function valueChanges(b: ResolvedBinding): { what: string; changed: ResolvedBinding }[] {
  const out: { what: string; changed: ResolvedBinding }[] = [];
  const add = (what: string, edit: (copy: ResolvedBinding) => void): void => {
    const copy = structuredClone(b);
    edit(copy);
    out.push({ what, changed: copy });
  };
  const inputs = (copy: ResolvedBinding): ResolvedInput[] =>
    copy.kind === 'direction' ? [copy.input] : copy.kind === 'offsetting' ? [copy.base] : copy.kind === 'resort' ? [] : copy.inputs;
  inputs(b).forEach((_i, i) => add(`load ${String(i)}`, (copy) => { inputs(copy)[i]!.load += 7; }));
  if (b.kind === 'resort') {
    add('block loads reversed', (copy) => { if (copy.kind === 'resort') copy.block.loads.reverse(); });
    add('block load replaced', (copy) => {
      if (copy.kind === 'resort') copy.block.loads[0] = { type: 'text', value: 'changed' };
    });
  }
  if (b.kind === 'offsetting') {
    // Only pairs the validator gives: loadDerived is the rebooking load exactly when the refund
    // load is its negative and it is above 0 (PR #58 review round 2, blocking 2).
    const loads = (copy: ResolvedBinding, refund: number, rebooking: number): void => {
      if (copy.kind !== 'offsetting') return;
      copy.refundLoad = refund;
      copy.rebookingLoad = rebooking;
      if (rebooking > 0 && refund === -rebooking) copy.loadDerived = rebooking;
      else delete copy.loadDerived;
    };
    add('offsetting loads with a derived amount', (copy) => loads(copy, -7, 7));
    add('offsetting loads with another derived amount', (copy) => loads(copy, -2.5, 2.5));
    add('offsetting loads with no derived amount', (copy) => loads(copy, -2, 5));
    add('offsetting loads of zero', (copy) => loads(copy, 0, 0));
  }
  const swapCase = (name: string): string => [...name].map((ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase())).join('');
  const sameKey = allCells(b).every((c) => swapCase(c.sheet).toLowerCase() === c.sheet.toLowerCase()) &&
    (b.kind !== 'resort' || swapCase(b.block.sheet).toLowerCase() === b.block.sheet.toLowerCase());
  if (sameKey) {
    add('every sheet name in another letter case', (copy) => {
      for (const c of allCells(copy)) c.sheet = swapCase(c.sheet);
      if (copy.kind === 'resort') copy.block.sheet = swapCase(copy.block.sheet);
    });
  }
  return out;
}

// An independent sfc32 with typed array state, and the nextBelow of Decision R7 on it.
function referenceRng(seed: Seed): { u32(): number; below(n: bigint): bigint } {
  const s = new Uint32Array(seed);
  const u32 = (): number => {
    const t = (s[0]! + s[1]! + s[3]!) >>> 0;
    const a = s[1]! ^ (s[1]! >>> 9);
    const b = s[2]! + (s[2]! << 3);
    const c = ((s[2]! << 21) | (s[2]! >>> 11)) >>> 0;
    s[3] = s[3]! + 1;
    s[0] = a;
    s[1] = b;
    s[2] = c + t;
    return t;
  };
  for (let i = 0; i < 12; i += 1) u32();
  return {
    u32,
    below(n: bigint): bigint {
      const bits = n.toString(2).length + 64;
      let acc = 0n;
      for (let i = 0; i < Math.ceil(bits / 32); i += 1) acc = (acc << 32n) | BigInt(u32());
      return (acc & ((1n << BigInt(bits)) - 1n)) % n;
    },
  };
}

describe('Property 10: the seeded generator is deterministic and in range', () => {
  it('gives the same seed for the same rule, built twice', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        const copy = structuredClone(binding);
        expect(seedFromRule(copy)).toEqual(seedFromRule(binding));
      }),
      { numRuns: 200 },
    );
  });

  it('gives a different seed when any one rule parameter changes', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        const changes = ruleChanges(binding);
        expect(changes.length).toBeGreaterThan(0);
        const seed = seedFromRule(binding);
        for (const { what, changed } of changes) expect(seedFromRule(changed), what).not.toEqual(seed);
      }),
      { numRuns: 200 },
    );
  });

  // PR #58 follow-up: no change above tests the kind field alone. No two kinds share their other
  // fields, so this copy keeps every parameter and names another kind: an object the validator
  // never gives, used only to show that the kind is part of the seed (Requirement 7, criterion 4).
  it('gives a different seed when only the kind changes', () => {
    const KINDS: readonly ResolvedBinding['kind'][] = ['direction', 'bounds', 'totals', 'resort', 'offsetting'];
    fc.assert(
      fc.property(arbBinding, fc.integer({ min: 1, max: KINDS.length - 1 }), (binding, step) => {
        const other = KINDS[(KINDS.indexOf(binding.kind) + step) % KINDS.length]!;
        const changed = { ...structuredClone(binding), kind: other } as ResolvedBinding;
        expect(seedFromRule(changed)).not.toEqual(seedFromRule(binding));
      }),
      { numRuns: 200 },
    );
  });

  it('gives the same seed when only workbook values or the letter case of sheet names change', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        const seed = seedFromRule(binding);
        for (const { what, changed } of valueChanges(binding)) expect(seedFromRule(changed), what).toEqual(seed);
      }),
      { numRuns: 200 },
    );
  });

  it('gives the same sequence for the same seed, and stays in [0, n)', () => {
    fc.assert(
      fc.property(arbSeed, fc.array(arbBound, { minLength: 1, maxLength: 12 }), (seed, bounds) => {
        const first = makeRng(seed);
        const replay = makeRng(seed);
        // The reference draws each value from the words Decision R7 names (PR #58 review round 1,
        // should fix 1).
        const reference = referenceRng(seed);
        for (const n of bounds) {
          const v = first.nextBelow(n);
          expect(v >= 0n && v < n).toBe(true);
          expect(replay.nextBelow(n)).toBe(v);
          expect(v).toBe(reference.below(n));
        }
        const word = first.nextU32();
        expect(replay.nextU32()).toBe(word);
        expect(word).toBe(reference.u32());
      }),
      { numRuns: 200 },
    );
  });

  it('stays in range for n of 1 and for n near 2^200', () => {
    fc.assert(
      fc.property(arbSeed, fc.bigInt({ min: 0n, max: 1000n }), (seed, offset) => {
        const rng = makeRng(seed);
        expect(rng.nextBelow(1n)).toBe(0n);
        const top = 2n ** 200n - offset;
        const v = rng.nextBelow(top);
        expect(v >= 0n && v < top).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
