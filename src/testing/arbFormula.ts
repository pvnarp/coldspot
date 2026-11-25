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

// ---------------------------------------------------------------------------------------------
// Feature plans for the cannot-test marks (task 17.16, Property 31).
//
// A plan names which reasons of Decision 5 a formula cell is built to carry. The text is rendered
// from the plan, so the test knows its answer by construction and never reads it back from the
// text. The defined names, links and lookup tables below are the plan's vocabulary: each name
// carries its own structured facts (what it uses, which functions it calls, whether the engine
// refuses it), written by hand next to the definition text.
// ---------------------------------------------------------------------------------------------

export type FeatureUnsupported = 'RANK' | 'INDIRECT' | 'LOOKUP' | 'XMATCH' | 'ZQFN';
export type FeatureVolatile = 'NOW' | 'TODAY' | 'RAND' | 'RANDBETWEEN';
export type FeatureWrap = 'bare' | 'iferror' | 'if' | 'plus' | 'sum';

export interface PlannedCall<F extends string> {
  fn: F;
  lower: boolean;
  wrap: FeatureWrap;
}

const CALL_TEXT: Record<FeatureUnsupported | FeatureVolatile, string> = {
  RANK: 'RANK(1,A1:A3)',
  INDIRECT: 'INDIRECT("A1")',
  LOOKUP: 'LOOKUP(2,$A$1:$A$3,$B$1:$B$3)',
  XMATCH: 'XMATCH(2,A1:A3)',
  ZQFN: 'ZQFN(1)',
  NOW: 'NOW()',
  TODAY: 'TODAY()',
  RAND: 'RAND()',
  RANDBETWEEN: 'RANDBETWEEN(1,2)',
};

function renderCall(call: PlannedCall<FeatureUnsupported | FeatureVolatile>): string {
  const raw = CALL_TEXT[call.fn];
  const text = call.lower ? raw.replace(/^[A-Z]+/, (head) => head.toLowerCase()) : raw;
  switch (call.wrap) {
    case 'bare':
      return text;
    case 'iferror':
      return `IFERROR(${text},0)`;
    case 'if':
      return `IF(TRUE,${text},1)`;
    case 'plus':
      return `1+${text}`;
    case 'sum':
      return `SUM(1,${text})`;
  }
}

// A defined name of the plan. `reference` is the stored text. `uses`, `calls` and `refused` are
// the facts the plan states about it. A refused name has a definition the engine cannot parse, so
// it is never loaded. Names end in letters, because a name that ends in digits reads as a cell.
export interface PlannedName {
  name: string;
  scope: string | null;
  reference: string;
  refused: boolean;
  uses: string[];
  calls: string[];
}

export const FEATURE_SHEET = 'Sheet1';
export const FEATURE_OTHER_SHEET = 'Other';
export const FEATURE_QUOTED_SHEET = 'INDEX(x)';

export const FEATURE_NAMES: readonly PlannedName[] = [
  { name: 'VolA', scope: null, reference: 'NOW()+1', refused: false, uses: [], calls: ['NOW'] },
  { name: 'volB', scope: null, reference: 'VolA*RAND()', refused: false, uses: ['VolA'], calls: ['RAND'] },
  { name: 'UnsA', scope: null, reference: 'RANK(1,Sheet1!$A$1:$A$3)', refused: false, uses: [], calls: ['RANK'] },
  {
    name: 'zUnsB',
    scope: null,
    reference: 'IFERROR(UnsA,LOOKUP(1,Sheet1!$A$1:$A$3,Sheet1!$B$1:$B$3))',
    refused: false,
    uses: ['UnsA'],
    calls: ['IFERROR', 'LOOKUP'],
  },
  { name: 'BadA', scope: null, reference: '1+', refused: true, uses: [], calls: [] },
  { name: 'BadB', scope: null, reference: 'VolA+BadA', refused: false, uses: ['VolA', 'BadA'], calls: [] },
  { name: 'CycA', scope: null, reference: 'CycB+1', refused: false, uses: ['CycB'], calls: [] },
  { name: 'cycB', scope: null, reference: 'CycA+TODAY()', refused: false, uses: ['CycA'], calls: ['TODAY'] },
  { name: 'RefA', scope: null, reference: 'RefB+', refused: true, uses: ['RefB'], calls: [] },
  { name: 'RefB', scope: null, reference: 'RefA+1', refused: false, uses: ['RefA'], calls: [] },
  { name: 'Scp', scope: null, reference: 'RANK(1,Sheet1!$A$1:$A$3)', refused: false, uses: [], calls: ['RANK'] },
  { name: 'Scp', scope: FEATURE_SHEET, reference: 'NOW()', refused: false, uses: [], calls: ['NOW'] },
  { name: 'Wide', scope: null, reference: 'Scp+1', refused: false, uses: ['Scp'], calls: [] },
  // PR #30 review round 2, should fix 8: a sheet-local name whose definition uses its workbook
  // namesake. Names inside a definition resolve at workbook scope, so this is not a cycle.
  { name: 'Shad', scope: null, reference: '7', refused: false, uses: [], calls: [] },
  { name: 'Shad', scope: FEATURE_SHEET, reference: 'Shad*2', refused: false, uses: ['Shad'], calls: [] },
  { name: 'Ghost', scope: null, reference: 'Nope!$A$1', refused: false, uses: [], calls: [] },
  { name: 'OneCell', scope: null, reference: 'Sheet1!$B$1', refused: false, uses: [], calls: [] },
  { name: 'OneChain', scope: null, reference: 'OneCell', refused: false, uses: ['OneCell'], calls: [] },
  {
    name: 'IdxName',
    scope: null,
    reference: 'INDEX(Sheet1!$A$1:$C$3,1,1)',
    refused: false,
    uses: [],
    calls: ['INDEX'],
  },
  {
    name: 'OffName',
    scope: null,
    reference: 'OFFSET(Sheet1!$A$1,0,0,3,1)',
    refused: false,
    uses: [],
    calls: ['OFFSET'],
  },
  // PR #30 review round 1, should fix 4: a diamond over a shared name (not circular), a plain-value
  // name, a name that refers to itself, a name that leads into the CycA and cycB cycle without
  // being part of it, and a chain that ends in the INDEX name.
  { name: 'DiaTop', scope: null, reference: 'DiaLeft+DiaRight', refused: false, uses: ['DiaLeft', 'DiaRight'], calls: [] },
  { name: 'DiaLeft', scope: null, reference: 'DiaBase+1', refused: false, uses: ['DiaBase'], calls: [] },
  { name: 'DiaRight', scope: null, reference: 'DiaBase*2', refused: false, uses: ['DiaBase'], calls: [] },
  { name: 'DiaBase', scope: null, reference: 'RANK(1,Sheet1!$A$1:$A$3)', refused: false, uses: [], calls: ['RANK'] },
  { name: 'Plain', scope: null, reference: '7', refused: false, uses: [], calls: [] },
  { name: 'Selfie', scope: null, reference: 'Selfie+1', refused: false, uses: ['Selfie'], calls: [] },
  { name: 'IntoCyc', scope: null, reference: 'CycA*2', refused: false, uses: ['CycA'], calls: [] },
  { name: 'IdxChain', scope: null, reference: 'IdxName', refused: false, uses: ['IdxName'], calls: [] },
];

// Names that a plan may write in a formula as a plain term. Lookup-table names are used only in
// tables, where `tableName` below decides the effect.
export const FEATURE_TERM_NAMES: readonly string[] = [
  'VolA', 'volB', 'UnsA', 'zUnsB', 'BadA', 'BadB', 'CycA', 'cycB', 'RefA', 'RefB', 'Scp', 'Wide', 'Ghost',
  'DiaTop', 'Plain', 'Selfie', 'IntoCyc', 'Shad',
];

// External links of the plan. Index 4 has no entry, so a reference to it reads "another file".
export const FEATURE_LINKS: readonly { index: number; file: string | null }[] = [
  { index: 1, file: 'Budget.xlsx' },
  { index: 2, file: 'plan.xlsx' },
  { index: 3, file: null },
];
export const FEATURE_LINK_INDEXES: readonly number[] = [1, 2, 3, 4];

export type TableForm =
  | 'cell'
  | 'absCell'
  | 'cellRange'
  | 'mixedRange'
  | 'otherSheetCell'
  | 'nameOne'
  | 'nameChain'
  | 'index'
  | 'offset'
  | 'nestedIndex'
  | 'rangeIndex'
  | 'nameIndex'
  | 'nameOffset'
  | 'nameInIf'
  | 'offsetNameInIf'
  | 'nameIndexChain'
  | 'several'
  | 'absSeveral'
  | 'otherSheetSeveral'
  | 'column'
  | 'ifText'
  | 'quotedSheet';

// The table text of each form, whether 9.12 marks it (`oneCell`) and whether HyperFormula 3.5.0
// parses it (`parses`, observed: a range with an INDEX end is a parse failure, so the cell also
// carries the 9.7 mark, as the design says). Both are the plan's statements.
export const TABLE_FORMS: Record<TableForm, { text: string; oneCell: boolean; parses: boolean }> = {
  cell: { text: 'B1', oneCell: true, parses: true },
  absCell: { text: '$B$1', oneCell: true, parses: true },
  cellRange: { text: 'B1:B1', oneCell: true, parses: true },
  mixedRange: { text: '$B$1:b1', oneCell: true, parses: true },
  otherSheetCell: { text: 'Sheet2!A1', oneCell: true, parses: true },
  nameOne: { text: 'OneCell', oneCell: true, parses: true },
  nameChain: { text: 'OneChain', oneCell: true, parses: true },
  index: { text: 'INDEX(A1:C3,1,1)', oneCell: true, parses: true },
  offset: { text: 'OFFSET(A1,0,0,3,1)', oneCell: true, parses: true },
  nestedIndex: { text: 'IF(TRUE,INDEX(A1:C3,1,1),A1:C3)', oneCell: true, parses: true },
  rangeIndex: { text: 'A1:INDEX(A1:A3,3)', oneCell: true, parses: false },
  nameIndex: { text: 'IdxName', oneCell: true, parses: true },
  nameOffset: { text: 'OffName', oneCell: true, parses: true },
  nameInIf: { text: 'IF(TRUE,IdxName,A1:C3)', oneCell: true, parses: true },
  offsetNameInIf: { text: 'IF(FALSE,A1:C3,OffName)', oneCell: true, parses: true },
  nameIndexChain: { text: 'IdxChain', oneCell: true, parses: true },
  several: { text: 'A1:B3', oneCell: false, parses: true },
  absSeveral: { text: '$A$1:$B$3', oneCell: false, parses: true },
  otherSheetSeveral: { text: 'Sheet2!A1:B3', oneCell: false, parses: true },
  column: { text: 'A:B', oneCell: false, parses: true },
  ifText: { text: 'IF(TRUE,A1:C3,"INDEX(OFFSET(")', oneCell: false, parses: true },
  quotedSheet: { text: "'INDEX(x)'!A1:B3", oneCell: false, parses: true },
};
export const TABLE_FORM_NAMES: readonly TableForm[] = Object.keys(TABLE_FORMS) as TableForm[];

export interface PlannedLookup {
  fn: 'VLOOKUP' | 'HLOOKUP';
  lower: boolean;
  table: TableForm;
}

function renderLookup(l: PlannedLookup): string {
  const name = l.lower ? l.fn.toLowerCase() : l.fn;
  return `${name}(2,${TABLE_FORMS[l.table].text},2,FALSE)`;
}

// The third argument of a planned MATCH.
export type MatchThird =
  | 'omitted'
  | 'empty'
  | 'emptyCellRef'
  | 'zero'
  | 'false'
  | 'one'
  | 'emptyText'
  | 'emptyTextRef'
  | 'volatileIf'
  | 'volatileKeyEmptyText';

export const MATCH_THIRDS: readonly MatchThird[] = [
  'omitted', 'empty', 'emptyCellRef', 'zero', 'false', 'one', 'emptyText', 'emptyTextRef',
  'volatileIf', 'volatileKeyEmptyText',
];

function renderMatch(third: MatchThird): string {
  switch (third) {
    case 'omitted':
      return 'MATCH(2,$A$1:$A$3)';
    case 'empty':
      return 'MATCH(2,$A$1:$A$3,)';
    case 'emptyCellRef':
      return 'MATCH(2,$A$1:$A$3,$H$9)';
    case 'zero':
      return 'MATCH(2,$A$1:$A$3,0)';
    case 'false':
      return 'MATCH(2,$A$1:$A$3,FALSE)';
    case 'one':
      return 'MATCH(2,$A$1:$A$3,1)';
    case 'emptyText':
      return 'MATCH(2,$A$1:$A$3,"")';
    case 'emptyTextRef':
      return 'MATCH(2,$A$1:$A$3,$F$1)';
    case 'volatileIf':
      return 'MATCH(2,$A$1:$A$3,IF(RAND()<1,"",0))';
    case 'volatileKeyEmptyText':
      return 'MATCH(RAND()*0+2,$A$1:$A$3,"")';
  }
}

// Fragments that carry no reason. Calls to OFFSET, INDEX and a name that only looks like a call,
// and MATCH or XLOOKUP over one cell.
export const NEUTRAL_FRAGMENTS: readonly string[] = [
  'MATCH(2,B1,0)',
  'MATCH(2,B1:B1,0)',
  '_xlfn.XLOOKUP(2,B1,B1)',
  'xlookup(2,$B$1:$B$1,$B$1:$B$1)',
  'OFFSET(A1,0,0,1,1)',
  'offset(A1,1,0)',
  'INDEX(A1:A3,2)',
  'SUM(A1:A3)',
  'LEN("NOW() RANK(1) INDEX(")',
  'LEN(\'Sheet2\'!A1)',
  'IFERROR(1,0)',
];

export interface FormulaFeatures {
  unparsable: boolean;
  array: boolean;
  unsupported: PlannedCall<FeatureUnsupported>[];
  volatile: PlannedCall<FeatureVolatile>[];
  /** Distinct by lower-cased name. */
  names: { name: string; lower: boolean }[];
  /** Distinct link indexes. */
  links: number[];
  matches: MatchThird[];
  lookups: PlannedLookup[];
  neutral: string[];
  /** Rotates the fragment order, which must not change the marks. */
  rotation: number;
}

const arbWrapKind: fc.Arbitrary<FeatureWrap> = fc.constantFrom('bare', 'iferror', 'if', 'plus', 'sum');

function arbPlannedCalls<F extends string>(pool: readonly F[]): fc.Arbitrary<PlannedCall<F>[]> {
  return fc.array(
    fc.record({ fn: fc.constantFrom(...pool), lower: fc.boolean(), wrap: arbWrapKind }),
    { maxLength: 3 },
  );
}

const arbFullPlan: fc.Arbitrary<FormulaFeatures> = fc.record({
  unparsable: fc.boolean(),
  array: fc.boolean(),
  unsupported: arbPlannedCalls<FeatureUnsupported>(['RANK', 'INDIRECT', 'LOOKUP', 'XMATCH', 'ZQFN']),
  volatile: arbPlannedCalls<FeatureVolatile>(['NOW', 'TODAY', 'RAND', 'RANDBETWEEN']),
  names: fc.uniqueArray(
    fc.record({ name: fc.constantFrom(...FEATURE_TERM_NAMES), lower: fc.boolean() }),
    { maxLength: 4, selector: (n) => n.name.toLowerCase() },
  ),
  links: fc.uniqueArray(fc.constantFrom(...FEATURE_LINK_INDEXES), { maxLength: 3 }),
  matches: fc.array(fc.constantFrom(...MATCH_THIRDS), { maxLength: 2 }),
  lookups: fc.array(
    fc.record({
      fn: fc.constantFrom<'VLOOKUP' | 'HLOOKUP'>('VLOOKUP', 'HLOOKUP'),
      lower: fc.boolean(),
      table: fc.constantFrom(...TABLE_FORM_NAMES),
    }),
    { maxLength: 3 },
  ),
  neutral: fc.array(fc.constantFrom(...NEUTRAL_FRAGMENTS), { maxLength: 3 }),
  rotation: fc.nat(30),
});

// A plan that plants nothing: only fragments that carry no reason, so the cell is unmarked.
const arbQuietPlan: fc.Arbitrary<FormulaFeatures> = fc.record({
  unparsable: fc.constant(false),
  array: fc.constant(false),
  unsupported: fc.constant([]),
  volatile: fc.constant([]),
  names: fc.constant([]),
  links: fc.constant([]),
  matches: fc.array(fc.constantFrom<MatchThird>('omitted', 'empty', 'emptyCellRef', 'zero', 'false', 'one'), {
    maxLength: 2,
  }),
  lookups: fc.array(
    fc.record({
      fn: fc.constantFrom<'VLOOKUP' | 'HLOOKUP'>('VLOOKUP', 'HLOOKUP'),
      lower: fc.boolean(),
      table: fc.constantFrom(...TABLE_FORM_NAMES.filter((t) => !TABLE_FORMS[t].oneCell)),
    }),
    { maxLength: 2 },
  ),
  neutral: fc.array(fc.constantFrom(...NEUTRAL_FRAGMENTS), { maxLength: 3 }),
  rotation: fc.nat(30),
});

// Sheet-scoped names with OFFSET calls are included: owner decision "Sheet-scoped names with
// OFFSET" (2026-11-25) makes the loader write such cells after the names.
export const arbFormulaFeatures: fc.Arbitrary<FormulaFeatures> = fc.oneof(
  { weight: 1, arbitrary: arbQuietPlan },
  { weight: 6, arbitrary: arbFullPlan },
);

// The formula text of a plan, without the leading `=`. Fragments are joined with `+`.
export function renderFormulaFeatures(features: FormulaFeatures): string {
  const pieces: string[] = [];
  if (features.unparsable) pieces.push('Table1[Col]');
  for (const c of features.unsupported) pieces.push(renderCall(c));
  for (const c of features.volatile) pieces.push(renderCall(c));
  for (const n of features.names) pieces.push(n.lower ? n.name.toLowerCase() : n.name);
  for (const index of features.links) pieces.push(`[${index}]Sheet1!A1`);
  for (const m of features.matches) pieces.push(renderMatch(m));
  for (const l of features.lookups) pieces.push(renderLookup(l));
  pieces.push(...features.neutral);
  if (pieces.length === 0) return '1';
  const turn = features.rotation % pieces.length;
  return [...pieces.slice(turn), ...pieces.slice(0, turn)].join('+');
}
