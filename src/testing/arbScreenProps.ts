import fc from 'fast-check';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { MACROS_MESSAGE, lookupWarningFinding } from '../model/findings';
import type { Finding } from '../model/findings';
import type { ImportRejection } from '../model/rejections';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { noNumberFormats } from '../rules/number/source';
import { validateBinding } from '../rules/binding/validate';
import { buildCellIndex } from '../rules/cellIndex';
import type { RuleEntry } from '../rules/state/rulesState';
import type { BindingIssue, BindingReasonCode, BrokenDetail, NotNarrowedNote, NotRunDetail, RuleResult, RuleSpec } from '../rules/types';
import { detailView } from '../rules/view/detailView';
import { hintsFor } from '../rules/view/fixHints';
import { mapView } from '../rules/view/mapTiles';
import { testableCount } from '../rules/view/testableCount';
import { problemFor, macrosWarningText } from '../app/guided/problems';
import { SITE_CONFIG } from '../app/guided/siteConfig';
import { FileProblem } from '../app/screens/FileProblem';
import { FindingDetail } from '../app/screens/FindingDetail';
import { FixScreen } from '../app/screens/FixScreen';
import { FooterCredit } from '../app/screens/FooterCredit';
import { CheckingScreen } from '../app/screens/CheckingScreen';
import { Landing } from '../app/screens/Landing';
import { Overview } from '../app/screens/Overview';
import { ResultsView } from '../app/screens/ResultsView';
import { SayScreen } from '../app/screens/SayScreen';
import { TOAST_TEXT, Toast } from '../app/screens/Toast';
import { ENGINE_FAILURE } from './arbWorkbookState';

// Generator of props for every Screen and verdict (spec 3, task 17.3, Property 22). Each case is a
// ready element. Workbook_Data strings (sheet names, the typed text of a Fix_Hint) come from
// `arbSafeText`, which avoids the banned words, and the components mark the nodes that show such data
// with a `data-workbook` attribute so the test can leave them out of the scan. Plain data only.

/** The words and stems the generated Workbook_Data must not contain, in lower case. */
export const BANNED_STEMS: readonly string[] = ['prov', 'proof', 'verif', 'pass', 'guarant', 'safe', 'correct', 'pay'];

const noBanned = (text: string): boolean => {
  const lower = text.toLowerCase();
  return !BANNED_STEMS.some((stem) => lower.includes(stem));
};

/** A short Workbook_Data string made of letters only and free of the banned words. */
export const arbSafeText: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z]{1,8}$/).filter(noBanned);

export interface ScreenCase {
  /** The Screen and its variant, for the failure message. */
  name: string;
  /** True for the All_Clear_State, where the word "correct" is banned too. */
  allClear: boolean;
  element: ReactElement;
}

const num = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'number', value: 5 } });
const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
function modelOf(sheet: string): WorkbookModel {
  return {
    fileName: 'x.xlsx',
    date1904: false,
    sheets: [
      {
        name: sheet,
        visibility: 'visible',
        // A1 to A3 (a sort block and an input), E1 and F1 (the refund and the rebooking) are typed numbers.
        cells: [num('A1'), num('A2'), num('A3'), num('E1'), num('F1'), fx('B1'), fx('C1'), fx('D1')],
      },
    ],
    names: [],
    externalLinks: [],
  };
}

const probe = { min: 0, max: 10, resolution: 1 };
const dir = (sheet: string, watched: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet, address: 'A1' }, probe },
  watched: { sheet, address: watched },
});

/** Every rule kind: Direction, Unchanged (both patterns), Bounds, Totals. */
export type RuleKind = 'direction' | 'resort' | 'offsettingPair' | 'bounds' | 'totals';
const KINDS: readonly RuleKind[] = ['direction', 'resort', 'offsettingPair', 'bounds', 'totals'];

function specOf(kind: RuleKind, sheet: string, money: boolean): RuleSpec {
  const cell = (address: string): { sheet: string; address: string } => ({ sheet, address });
  switch (kind) {
    case 'direction':
      return dir(sheet, 'B1');
    case 'resort':
      return { kind: 'unchanged', pattern: 'resort', watched: cell('B1'), sortBlock: { sheet, range: 'A1:A3' } };
    case 'offsettingPair':
      return {
        kind: 'unchanged',
        pattern: 'offsettingPair',
        watched: cell('B1'),
        base: { cell: cell('A1'), probe },
        refund: cell('E1'),
        rebooking: cell('F1'),
        ...(money ? { money: true } : {}),
      };
    case 'bounds':
      return { kind: 'bounds', watched: cell('B1'), lower: 0, upper: 10, inputs: [{ target: { sheet, range: 'A1' }, probe }] };
    case 'totals':
      return {
        kind: 'totals',
        total: cell('C1'),
        rows: [{ sheet, range: 'B1' }],
        inputs: [{ target: { sheet, range: 'A1' }, probe }],
        ...(money ? { money: true } : {}),
      };
  }
}

// A Broken result that fits the kind: the expected and actual sides the kind's own checker produces.
function brokenOf(kind: RuleKind, sheet: string, note: NotNarrowedNote | null): BrokenDetail {
  const at = (address: string): { sheet: string; address: string } => ({ sheet, address });
  const noteField = note === null ? {} : { note };
  switch (kind) {
    case 'direction':
      return {
        cell: at('B1'),
        inputs: [{ cell: at('A1'), value: 6 }],
        pair: { from: 5, raised: 6 },
        expected: { kind: 'notBelow', value: 9 },
        actual: { kind: 'number', value: 3 },
        ...noteField,
      };
    case 'resort':
      return {
        cell: at('B1'),
        inputs: [
          { cell: at('A1'), value: 3 },
          { cell: at('A2'), value: 1 },
          { cell: at('A3'), value: 2 },
        ],
        expected: { kind: 'observed', value: { kind: 'number', value: 100 } },
        actual: { kind: 'number', value: 90 },
        ...noteField,
      };
    case 'offsettingPair':
      return {
        cell: at('B1'),
        inputs: [
          { cell: at('A1'), value: 5 },
          { cell: at('E1'), value: 2 },
          { cell: at('F1'), value: 2 },
        ],
        expected: { kind: 'observed', value: { kind: 'number', value: 100 } },
        actual: { kind: 'number', value: 130 },
        ...noteField,
      };
    case 'bounds':
      return {
        cell: at('B1'),
        inputs: [{ cell: at('A1'), value: 5 }],
        expected: { kind: 'between', lower: 0, upper: 10 },
        actual: { kind: 'number', value: 14 },
        ...noteField,
      };
    case 'totals':
      return {
        cell: at('C1'),
        inputs: [{ cell: at('A1'), value: 5 }],
        expected: { kind: 'sum', value: 30 },
        actual: { kind: 'number', value: 31 },
        ...noteField,
      };
  }
}

type Status = 'holds' | 'broken' | 'cantTest' | 'notRun' | 'unchecked';
const STATUSES: readonly Status[] = ['holds', 'broken', 'cantTest', 'notRun', 'unchecked'];
const NOTES: readonly (NotNarrowedNote | null)[] = [null, 'noNarrowing', 'capRanOut', 'pairNotNarrowed'];

// Every reason code a Fix_Hint can be written for. The record makes a new code a type error here.
const REASON_TABLE: Record<BindingReasonCode, true> = {
  unknown_sheet: true,
  invalid_address: true,
  too_many_cells: true,
  formula_cell: true,
  empty_cell: true,
  not_a_number: true,
  not_a_usable_constant: true,
  too_few_rows: true,
  duplicate_cell: true,
  cell_used_twice: true,
  lower_above_upper: true,
  min_above_max: true,
  resolution_not_positive: true,
  negative_refund_amount: true,
  non_finite_number: true,
  probe_range_missing: true,
};
export const REASON_CODES = Object.keys(REASON_TABLE) as BindingReasonCode[];

/** How a Not_Run result came about: an internal fault, a rejected scenario, or a validation failure of one code. */
type NotRunKind = 'internal' | 'rejection' | BindingReasonCode;
const NOT_RUN_KINDS: readonly NotRunKind[] = ['internal', 'rejection', ...REASON_CODES];

interface EntryShape {
  status: Status;
  kind: RuleKind;
  money: boolean;
  notRun: NotRunKind;
}

function notRunOf(how: NotRunKind, sheet: string): NotRunDetail {
  if (how === 'internal') return { internal: true };
  if (how === 'rejection') return { rejection: { code: 'no_workbook' } };
  return { issues: [{ parameter: 'watched', subject: sheet, reasons: [how] }] };
}

function entryOf(
  id: number,
  sheet: string,
  status: Status,
  note: NotNarrowedNote | null,
  tried: number,
  shape: Omit<EntryShape, 'status'> = { kind: 'direction', money: false, notRun: 'internal' },
): RuleEntry {
  const rule = { id, revision: 0, spec: specOf(shape.kind, sheet, shape.money) };
  const base = { ruleId: id, revision: 0, scenariosTried: tried };
  let result: RuleResult | null;
  switch (status) {
    case 'unchecked':
      result = null;
      break;
    case 'holds':
      result = { ...base, status: 'holds' };
      break;
    case 'broken':
      result = { ...base, status: 'broken', broken: brokenOf(shape.kind, sheet, note) };
      break;
    case 'cantTest':
      result = { ...base, status: 'cantTest', cantTest: { cells: [{ cell: { sheet, address: 'C1' }, reasons: [{ type: 'unparsable' }] }] } };
      break;
    case 'notRun':
      result = { ...base, status: 'notRun', notRun: notRunOf(shape.notRun, sheet) };
      break;
  }
  return { rule, result };
}

interface Shared {
  sheet: string;
  shapes: EntryShape[];
  note: NotNarrowedNote | null;
  tried: number;
  macros: boolean;
  lookup: boolean;
}

const arbShape: fc.Arbitrary<EntryShape> = fc.record({
  status: fc.constantFrom(...STATUSES),
  kind: fc.constantFrom(...KINDS),
  money: fc.boolean(),
  notRun: fc.constantFrom(...NOT_RUN_KINDS),
});

const arbShared: fc.Arbitrary<Shared> = fc.record({
  sheet: arbSafeText,
  shapes: fc.array(arbShape, { minLength: 0, maxLength: 5 }),
  note: fc.constantFrom(...NOTES),
  tried: fc.integer({ min: 0, max: 2001 }),
  macros: fc.boolean(),
  lookup: fc.boolean(),
});

function entriesOf(s: Shared): RuleEntry[] {
  return s.shapes.map((shape, i) => entryOf(i + 1, s.sheet, shape.status, s.note, s.tried, shape));
}
function findingsOf(s: Shared): Finding[] {
  return s.lookup ? [lookupWarningFinding({ sheet: s.sheet, address: 'B1' }, 'A1', ['VLOOKUP'])] : [];
}
const macrosOf = (s: Shared): string | null => (s.macros ? macrosWarningText(MACROS_MESSAGE) : null);
const none = (): void => undefined;

function overviewOf(s: Shared, entries: RuleEntry[]): ReactElement {
  const model = modelOf(s.sheet);
  const findings = findingsOf(s);
  const counts = testableCount(model, findings);
  return createElement(Overview, {
    model,
    findings,
    entries,
    counts,
    map: mapView(model, findings, entries, counts),
    macros: macrosOf(s),
    recheck: { busy: false, problem: null, onOpen: none },
    onSwitch: none,
    onDetail: none,
    onFix: none,
    onSeeFindings: none,
    onAddRule: none,
    onTryAnother: none,
  });
}

const REJECTIONS: readonly ImportRejection[] = [
  { code: 'bad_extension', received: '.txt', accepted: ['.xlsx', '.xlsm'] },
  { code: 'not_workbook' },
  { code: 'unreadable' },
  { code: 'password_protected' },
  { code: 'too_large', bytes: 20_000_000, limitBytes: 10485760 },
  { code: 'empty' },
  { code: 'multiple_files', count: 2 },
  { code: 'import_timeout', limitMs: 30000 },
  { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
  { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 },
  { code: 'fetch_failed', step: 'fetching the sample' },
];

const arbProblem = fc.oneof(
  fc.constantFrom(...REJECTIONS).map((r) => problemFor(r)),
  fc.constant(problemFor(ENGINE_FAILURE)),
  fc.constant(problemFor('no_formulas')),
);

const landing: fc.Arbitrary<ScreenCase> = fc
  .tuple(fc.option(arbProblem, { nil: null }), fc.constantFrom<'file' | 'sample' | null>(null, 'file', 'sample'))
  .map(([problem, busy]) => ({
    name: 'landing',
    allClear: false,
    element: createElement(Landing, { problem, busy, config: SITE_CONFIG, onOpenFiles: none, onOpenSample: none }),
  }));

const fileProblem: fc.Arbitrary<ScreenCase> = fc.tuple(arbProblem, fc.boolean()).map(([problem, embedded]) => ({
  name: 'file problem',
  allClear: false,
  element: createElement(FileProblem, { problem, onChoose: none, embedded }),
}));

const say: fc.Arbitrary<ScreenCase> = arbShared.map((s) => ({
  name: 'say',
  allClear: false,
  element: createElement(SayScreen, {
    model: modelOf(s.sheet),
    entries: entriesOf(s),
    findings: findingsOf(s),
    checking: false,
    macros: macrosOf(s),
    draft: null,
    onAdd: none,
    onChange: none,
    onRemove: none,
    onCheck: none,
    onFix: none,
  }),
}));

// The Fix_Hints come from spec 2's `hintsFor` for every reason code, with the typed Workbook_Data as the
// issue subject (a plain text or a Cell_Label). Each template of the form is shown too.
const TEMPLATE_IDS = ['offsetting_pair', 'direction', 'bounds', 'totals', 'resort'] as const;
const fix: fc.Arbitrary<ScreenCase> = fc
  .tuple(
    arbSafeText,
    arbSafeText,
    fc.boolean(),
    fc.array(fc.constantFrom(...REASON_CODES), { minLength: 0, maxLength: 3 }),
    fc.constantFrom(...TEMPLATE_IDS),
  )
  .map(([sheet, typed, asLabel, codes, templateId]) => {
    const issues: BindingIssue[] = codes.map((code, i) => ({
      parameter: i === 0 ? 'watched' : 'input',
      subject: asLabel ? `${sheet}!${typed}` : typed,
      reasons: [code],
    }));
    const hints = hintsFor(issues, {});
    return {
      name: 'fix',
      allClear: false,
      element: createElement(FixScreen, {
        draft: { templateId, slots: {}, editing: null },
        sheets: [sheet],
        hints,
        subjects: issues.map((issue) => issue.subject),
        onEdit: none,
        onAdd: none,
        onBack: none,
      }),
    };
  });

const checking: fc.Arbitrary<ScreenCase> = fc
  .tuple(fc.option(arbSafeText, { nil: null }), fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 5 }), fc.boolean())
  .map(([running, a, b, reduced]) => ({
    name: 'checking',
    allClear: false,
    element: createElement(CheckingScreen, {
      finished: Math.min(a, b),
      total: Math.max(a, b),
      runningSentence: running,
      budget: 2000,
      planned: 78,
      reduced,
    }),
  }));

const overview: fc.Arbitrary<ScreenCase> = arbShared.map((s) => {
  const entries = entriesOf(s);
  const clear = entries.length > 0 && entries.every((e) => e.result !== null && e.result.status === 'holds');
  return { name: clear ? 'all clear' : 'overview', allClear: clear, element: overviewOf(s, entries) };
});

// A guaranteed All_Clear_State: every rule holds, one to three rules, any tried count.
const allClear: fc.Arbitrary<ScreenCase> = fc
  .tuple(arbShared, fc.integer({ min: 1, max: 3 }))
  .map(([s, n]) => ({
    name: 'all clear',
    allClear: true,
    element: overviewOf(s, Array.from({ length: n }, (_, i) => entryOf(i + 1, s.sheet, 'holds', null, s.tried))),
  }));

const results: fc.Arbitrary<ScreenCase> = fc.tuple(arbShared, arbProblem, fc.boolean()).map(([s, problem, withProblem]) => ({
  name: 'results',
  allClear: false,
  element: createElement(ResultsView, {
    model: modelOf(s.sheet),
    findings: findingsOf(s),
    partialLoad: null,
    entries: entriesOf(s),
    macros: macrosOf(s),
    recheck: { busy: false, problem: withProblem ? problem : null, onOpen: none },
    onSwitch: none,
    onDetail: none,
    onFix: none,
    onAddRule: none,
  }),
}));

const detail: fc.Arbitrary<ScreenCase> = fc
  .tuple(arbSafeText, fc.constantFrom(...NOTES), fc.constantFrom(...KINDS), fc.boolean())
  .map(([sheet, note, kind, money]) => {
    const model = modelOf(sheet);
    const entry = entryOf(1, sheet, 'broken', note, 40, { kind, money, notRun: 'internal' });
    const checked = validateBinding(entry.rule.spec, buildCellIndex(model));
    const view = detailView(entry.rule, entry.result, checked.ok ? checked.binding : undefined, noNumberFormats);
    if (view === null) throw new Error('the generated Broken result has no detail');
    return { name: 'detail', allClear: false, element: createElement(FindingDetail, { detail: view, onBack: none }) };
  });

const toast: fc.Arbitrary<ScreenCase> = fc.constantFrom(...Object.values(TOAST_TEXT)).map((message) => ({
  name: 'toast',
  allClear: false,
  element: createElement(Toast, { message, id: 1, onDismiss: none }),
}));

const footer: fc.Arbitrary<ScreenCase> = fc.constant({ name: 'footer', allClear: false, element: createElement(FooterCredit, { onStart: () => undefined }) });

/** Props for every Screen and verdict, with and without the notes, as ready elements. */
export const arbScreenProps: fc.Arbitrary<ScreenCase> = fc.oneof(
  landing,
  fileProblem,
  say,
  fix,
  checking,
  overview,
  allClear,
  results,
  detail,
  toast,
  footer,
);
