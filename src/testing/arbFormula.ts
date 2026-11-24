import fc from 'fast-check';
import type { ArgSlot } from '../engine/formula/calls';

// A generated formula and the calls it contains, in order of their start offset (outer call
// before the calls nested in its arguments, left to right). The expected calls are built from
// the generator's own structure, not by reading the text back.
export interface ExpectedCall {
  name: string; // upper case, no future-function prefix
  args: ArgSlot[];
}

export interface GeneratedFormula {
  text: string; // formula text without the leading '='
  calls: ExpectedCall[];
}

interface Piece {
  text: string;
  calls: ExpectedCall[];
}

// Characters that stress the tokenizer: separators, quotes, brackets, spaces, non-ASCII letters,
// a combining mark and an emoji (two UTF-16 units).
const TEXT_CHARS: readonly string[] = [
  'a', 'Z', '0', ' ', ',', ';', '(', ')', '{', '}', '[', ']', '!', '"', "'", ':', '#',
  'INDEX(', '?', 'e\u0301', '\u00e9', '\u65e5\u672c', '\ud83d\ude00', '\u00df',
];

const arbText: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...TEXT_CHARS), { maxLength: 6 })
  .map((parts) => parts.join(''));

const arbStringLiteral: fc.Arbitrary<Piece> = arbText.map((t) => ({
  text: `"${t.replace(/"/g, '""')}"`,
  calls: [],
}));

const arbQuotedSheetRef: fc.Arbitrary<Piece> = fc
  .tuple(arbText, fc.constantFrom('A1', '$B$2', 'C3:D4'))
  .map(([name, ref]) => ({ text: `'${name.replace(/'/g, "''")}'!${ref}`, calls: [] }));

const arbArrayConstant: fc.Arbitrary<Piece> = fc
  .integer({ min: 1, max: 3 })
  .chain((width) =>
    fc.array(
      fc.array(
        fc.oneof(
          fc.integer({ min: -9, max: 99 }).map(String),
          arbStringLiteral.map((p) => p.text),
          fc.constantFrom('TRUE', '#N/A'),
        ),
        { minLength: width, maxLength: width },
      ),
      { minLength: 1, maxLength: 3 },
    ),
  )
  .map((rows) => ({ text: `{${rows.map((r) => r.join(',')).join(';')}}`, calls: [] }));

const arbBoolean: fc.Arbitrary<Piece> = fc
  .tuple(fc.constantFrom('TRUE', 'FALSE'), fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }))
  .map(([word, flips]) => ({
    text: [...word].map((c, i) => (flips[i] === true ? c.toLowerCase() : c)).join(''),
    calls: [] as ExpectedCall[],
  }));

// Text that is not a call: a name before a space and `(` is not a call, and a structured
// reference keeps its commas and escaped brackets (`'[`, `']`, `'#`, `''`) inside one token.
const arbNonCall: fc.Arbitrary<Piece> = fc
  .constantFrom(
    'INDEX (A1:B5,1,0)',
    'offset (A1,1)',
    '_xlfn.Index (A1:A3,2)',
    "Bands[[Age '[0,18)]]",
    "Bands[[Age '],'#x]]",
    "Bands[[It''s]]",
    "Table1[[#Headers],[Col '[1]]",
    'Table1[Col]',
    '[2]Jan:Dec!B4',
    '[1]2025!B4',
    "'[2]Jan:Dec'!B4",
    "'[3]2025 Plan'!A1",
    '[2]2025Q1!B4',
    "'[2]Jan Plan':'Dec Plan'!B4",
  )
  .map((text) => ({ text, calls: [] as ExpectedCall[] }));

const arbLeaf: fc.Arbitrary<Piece> = fc.oneof(
  fc.integer({ min: -50, max: 500 }).map((n) => ({ text: String(n), calls: [] as ExpectedCall[] })),
  fc.constantFrom('A1', '$A$1', 'B2:C9', 'Rate', 'Sheet2!A1', '[1]Sheet1!A1', '#REF!', '1.5E+3')
    .map((text) => ({ text, calls: [] as ExpectedCall[] })),
  arbBoolean,
  arbNonCall,
  arbStringLiteral,
  arbQuotedSheetRef,
  arbArrayConstant,
);

const arbName: fc.Arbitrary<{ written: string; name: string }> = fc
  .tuple(
    fc.constantFrom('', '', '_xlfn.', '_xlws.', '_XLFN.'),
    fc.constantFrom(
      'SUM', 'MATCH', 'VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'LOOKUP', 'IF', 'IFERROR', 'INDEX',
      'OFFSET', 'NOW', 'FOOBAR', 'IsEligible?', 'RANDBETWEEN', 'Cre\u0301ditNet', 'CR\u00c9DITNET',
    ),
    fc.constantFrom<'upper' | 'lower' | 'mixed'>('upper', 'lower', 'mixed'),
  )
  .map(([prefix, base, style]) => {
    const body =
      style === 'upper'
        ? base
        : style === 'lower'
          ? base.toLowerCase()
          : base.replace(/./g, (c, i: number) => (i % 2 === 0 ? c.toLowerCase() : c));
    return { written: `${prefix}${body}`, name: base.toUpperCase() };
  });

const arbPad: fc.Arbitrary<string> = fc.constantFrom('', '', ' ', '  ', '\u00a0');

type ArgNode = { kind: 'empty'; pad: string } | { kind: 'expr'; piece: Piece; before: string; after: string };

function arbCall(depth: number): fc.Arbitrary<Piece> {
  const arbArg: fc.Arbitrary<ArgNode> = fc.oneof(
    { weight: 1, arbitrary: arbPad.map((pad): ArgNode => ({ kind: 'empty', pad })) },
    {
      weight: 4,
      arbitrary: fc
        .tuple(depth > 0 ? fc.oneof(arbLeaf, arbCall(depth - 1)) : arbLeaf, arbPad, arbPad)
        .map(([piece, before, after]): ArgNode => ({ kind: 'expr', piece, before, after })),
    },
  );
  return fc.tuple(arbName, fc.array(arbArg, { maxLength: 6 }), arbPad).map(([n, args0, pad]) => {
    // One written-empty slot cannot be told from `F()`, which has zero slots.
    const args: ArgNode[] = args0.length === 1 && args0[0]?.kind === 'empty' ? [] : args0;
    const slots: ArgSlot[] = args.map((a) =>
      a.kind === 'empty' ? { kind: 'empty' } : { kind: 'expression', text: a.piece.text },
    );
    const body = args
      .map((a) => (a.kind === 'empty' ? a.pad : `${a.before}${a.piece.text}${a.after}`))
      .join(',');
    const inner: ExpectedCall[] = args.flatMap((a) => (a.kind === 'expr' ? a.piece.calls : []));
    return {
      text: `${n.written}(${args.length === 0 ? pad : body})`,
      calls: [{ name: n.name, args: slots }, ...inner],
    };
  });
}

// A formula whose top level is a call, optionally wrapped in an operator expression.
export const arbGeneratedFormula: fc.Arbitrary<GeneratedFormula> = fc
  .tuple(
    arbCall(3),
    fc.constantFrom<readonly [string, string]>(['', ''], ['1+', ''], ['-', '+1'], ['(', ')'], ['"x"&', '']),
  )
  .map(([call, [pre, post]]) => ({ text: `${pre}${call.text}${post}`, calls: call.calls }));
