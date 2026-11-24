import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cannotTestMessage } from '../../model/findings';
import type { ExternalLinkModel } from '../../model/workbook';
import type { LookupArg } from '../lookup/classify';
import type { NameDefinition } from './names';
import { collectOwnReasons, type OwnReasonsContext } from './ownReasons';

// Run through Vitest in the container (headless session), not in the Kiro IDE.

const RUNS = 100;

const SUPPORTED: ReadonlySet<string> = new Set([
  'SUM',
  'IF',
  'MATCH',
  'VLOOKUP',
  'HLOOKUP',
  'NOW',
  'RAND',
  'RANDBETWEEN',
  'TODAY',
]);

const UNSUPPORTED_POOL: readonly string[] = [
  'RANK',
  'FOO',
  'BAR',
  'ZETA',
  'AAA',
  'PERCENTILE',
  'LOOKUP',
  'INDIRECT',
  'CONCAT',
];
const VOLATILE_POOL: readonly string[] = ['RAND', 'RANDBETWEEN', 'NOW', 'TODAY'];
// Defined names, with non-ASCII letters on purpose.
const NAME_POOL: readonly string[] = ['Stamp', 'Tarif', 'Prix_\u00e9', 'Gr\u00f6\u00dfe', '\u00d1and\u00fa', 'Zo\u00eb'];
const UNUSABLE_POOL: readonly string[] = ['Tax', 'rate', 'Zo\u00eb', '\u00c4rger', 'Base_\u00e9', 'KURS'];
const FILE_POOL: readonly string[] = [
  'Budget.xlsx',
  'budget2.xlsx',
  'Z\u00fcrich plan.xlsx',
  '\u00e9t\u00e9.xlsx',
  'Alpha.xlsx',
  'omega.xlsx',
];

// Strings hide lookalike calls from every check.
const NOISE = '+IF(1,"Gr\u00f6\u00dfe NOW() RANK(1) \u00e9",SUM(2))';

function def(name: string, text: string, usable = true): NameDefinition {
  return { name, scope: null, text, usable };
}

function context(overrides: Partial<OwnReasonsContext> = {}): OwnReasonsContext {
  return {
    sheet: 'Sheet1',
    isSupported: (n) => SUPPORTED.has(n),
    names: [],
    links: [],
    evaluateArg: () => ({ type: 'number', value: 1 }),
    ...overrides,
  };
}

function messagesOf(text: string, overrides: Partial<OwnReasonsContext> = {}): string[] {
  return collectOwnReasons({ text, isArray: false, isParsable: true }, context(overrides)).map(
    cannotTestMessage,
  );
}

// Reference helpers, written separately from the implementation.
function codeUnitSort(values: readonly string[]): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function distinctUpper(values: readonly string[]): string[] {
  return codeUnitSort([...new Set(values.map((v) => v.toUpperCase()))]);
}

function joinNames(names: readonly string[]): string {
  if (names.length === 1) return names[0] as string;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] as string}`;
}

function styled(name: string, style: 'upper' | 'lower' | 'alt'): string {
  if (style === 'upper') return name.toUpperCase();
  if (style === 'lower') return name.toLowerCase();
  return [...name].map((ch, i) => (i % 2 === 0 ? ch.toLowerCase() : ch.toUpperCase())).join('');
}

const arbStyle = fc.constantFrom<'upper' | 'lower' | 'alt'>('upper', 'lower', 'alt');

interface Call {
  name: string;
  style: 'upper' | 'lower' | 'alt';
  prefix: boolean;
}

// One to four distinct functions from the pool, some written twice, in any case and with or
// without a future-function prefix.
function arbCalls(pool: readonly string[]): fc.Arbitrary<Call[]> {
  return fc
    .uniqueArray(fc.constantFrom(...pool), { minLength: 1, maxLength: 4 })
    .chain((names) =>
      fc.tuple(
        fc.constant(names),
        fc.array(fc.boolean(), { minLength: names.length, maxLength: names.length }),
        fc.array(fc.tuple(arbStyle, fc.boolean()), { minLength: 8, maxLength: 8 }),
      ),
    )
    .map(([names, dup, looks]) => {
      const calls: Call[] = [];
      names.forEach((name, i) => {
        const copies = dup[i] === true ? 2 : 1;
        for (let c = 0; c < copies; c++) {
          const look = looks[calls.length % looks.length];
          calls.push({ name, style: look?.[0] ?? 'upper', prefix: look?.[1] ?? false });
        }
      });
      return calls;
    });
}

function callText(calls: readonly Call[]): string {
  return calls
    .map((c) => `${c.prefix ? '_xlfn.' : ''}${styled(c.name, c.style)}(1)`)
    .join('+');
}

function verb(count: number): string {
  return count === 1 ? 'gives' : 'give';
}

describe('cannot-test message text', () => {
  // Feature: workbook-import-formula-runner, Property 16: Cannot-test messages are exactly the required text
  it('Property 16: Cannot-test messages are exactly the required text', () => {
    // Unsupported functions, direct.
    fc.assert(
      fc.property(arbCalls(UNSUPPORTED_POOL), (calls) => {
        const listed = distinctUpper(calls.map((c) => c.name));
        const messages = messagesOf(callText(calls) + NOISE);
        const expected = `This cell uses ${joinNames(listed)}, which Coldspot cannot calculate, so it cannot be tested.`;
        expect(messages).toEqual([expected]);
        for (const name of listed) expect(messages[0]?.split(name).length).toBeGreaterThanOrEqual(2);
      }),
      { numRuns: RUNS },
    );

    // Volatile functions, direct: "gives" for one name, "give" for two or more.
    fc.assert(
      fc.property(arbCalls(VOLATILE_POOL), (calls) => {
        const listed = distinctUpper(calls.map((c) => c.name));
        const expected = `This cell uses ${joinNames(listed)}, which ${verb(listed.length)} a different result each time, so it cannot be tested.`;
        expect(messagesOf(callText(calls) + NOISE)).toEqual([expected]);
      }),
      { numRuns: RUNS },
    );

    // Volatile functions reached through a defined name.
    fc.assert(
      fc.property(
        arbCalls(VOLATILE_POOL),
        fc.constantFrom(...NAME_POOL),
        fc.boolean(),
        (calls, name, lowerUse) => {
          const listed = distinctUpper(calls.map((c) => c.name));
          const use = lowerUse ? name.toLowerCase() : name;
          const expected = `This cell uses the name ${name}, whose definition uses ${joinNames(listed)}, which ${verb(listed.length)} a different result each time, so it cannot be tested.`;
          expect(messagesOf(`${use}+1`, { names: [def(name, callText(calls))] })).toEqual([expected]);
        },
      ),
      { numRuns: RUNS },
    );

    // Unsupported functions reached through a defined name.
    fc.assert(
      fc.property(arbCalls(UNSUPPORTED_POOL), fc.constantFrom(...NAME_POOL), (calls, name) => {
        const listed = distinctUpper(calls.map((c) => c.name));
        const expected = `This cell uses the name ${name}, whose definition uses ${joinNames(listed)}, which Coldspot cannot calculate, so it cannot be tested.`;
        expect(messagesOf(name, { names: [def(name, callText(calls))] })).toEqual([expected]);
      }),
      { numRuns: RUNS },
    );

    // Unusable names reached through a defined name: once each, A to Z ignoring case.
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...UNUSABLE_POOL), {
          minLength: 1,
          maxLength: 4,
          selector: (n) => n.toLowerCase(),
        }),
        fc.constantFrom(...NAME_POOL.filter((n) => !UNUSABLE_POOL.includes(n))),
        (unusable, outer) => {
          const listed = codeUnitSort(unusable.map((n) => n.toLowerCase())).map(
            (lower) => unusable.find((n) => n.toLowerCase() === lower) as string,
          );
          const names = [def(outer, unusable.join('+')), ...unusable.map((n) => def(n, '#ERROR!', false))];
          const expected = `This cell uses the name ${outer}, whose definition uses the name ${joinNames(listed)}, which Coldspot cannot load, so it cannot be tested.`;
          expect(messagesOf(outer, { names })).toEqual([expected]);
        },
      ),
      { numRuns: RUNS },
    );

    // Fixed-text messages: unusable name, circular chain, one-cell lookup, empty-text match type.
    fc.assert(
      fc.property(fc.constantFrom(...UNUSABLE_POOL), (name) => {
        expect(messagesOf(`${name}*2`, { names: [def(name, '#ERROR!', false)] })).toEqual([
          `This cell uses the name ${name}, which Coldspot cannot load, so it cannot be tested.`,
        ]);
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...NAME_POOL), {
          minLength: 2,
          maxLength: 2,
          selector: (n) => n.toLowerCase(),
        }),
        (pair) => {
          const [a, b] = pair as [string, string];
          const names = [def(a, `${b}+1`), def(b, `${a}+1`)];
          expect(messagesOf(a, { names })).toEqual([
            `This cell uses the name ${a}, whose chain of names is circular, so it cannot be tested.`,
          ]);
        },
      ),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(
        fc.constantFrom('VLOOKUP', 'HLOOKUP'),
        arbStyle,
        fc.constantFrom('B2', '$B$2', 'B2:B2', 'Sheet2!B2', '$B$2:b2'),
        (fn, style, table) => {
          expect(messagesOf(`${styled(fn, style)}(A1,${table},1,0)`)).toEqual([
            "Coldspot's formula engine can't calculate this lookup, so this cell is not tested.",
          ]);
        },
      ),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(arbStyle, fc.constantFrom('A1', '"\u00e9"', '7'), (style, first) => {
        const evaluateArg = (expression: string): LookupArg =>
          expression === '""' ? { type: 'text', value: '' } : { type: 'number', value: 1 };
        expect(messagesOf(`${styled('MATCH', style)}(${first},B1:B5,"")`, { evaluateArg })).toEqual([
          "Coldspot's formula engine can't calculate this lookup's empty-text match type, so this cell is not tested.",
        ]);
      }),
      { numRuns: RUNS },
    );

    // External files: one message per distinct file, A to Z by name ignoring case, "another file"
    // for a link with no known file or an index with no link entry.
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...FILE_POOL), { minLength: 0, maxLength: 3 }),
        fc.boolean(),
        fc.boolean(),
        (files, withNullLink, withMissingIndex) => {
          const links: ExternalLinkModel[] = files.map((file, i) => ({ index: i + 1, file }));
          const refs = files.map((_f, i) => `[${i + 1}]Sheet1!A1`);
          if (withNullLink) {
            links.push({ index: 20, file: null });
            refs.push('[20]Sheet1!A1');
          }
          if (withMissingIndex) refs.push('[99]Sheet1!A1');
          if (refs.length === 0) return;
          const keys: string[] = [...files];
          const hasUnknown = withNullLink || withMissingIndex;
          const lowered = codeUnitSort(keys.map((f) => f.toLowerCase()));
          const ordered = lowered.map((l) => keys.find((f) => f.toLowerCase() === l) as string);
          const expected = ordered.map(
            (f) => `This cell refers to the file "${f}", which Coldspot does not open, so it cannot be tested.`,
          );
          const unknownText = 'This cell refers to another file, which Coldspot does not open, so it cannot be tested.';
          // "another file" sorts as the text "another file" among the file names.
          const all = [...ordered.map((f) => ({ key: f.toLowerCase(), text: expected[ordered.indexOf(f)] as string }))];
          if (hasUnknown) all.push({ key: 'another file', text: unknownText });
          all.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
          expect(messagesOf(`${refs.join('+')}+1`, { links })).toEqual(all.map((x) => x.text));
        },
      ),
      { numRuns: RUNS },
    );
  });
});
