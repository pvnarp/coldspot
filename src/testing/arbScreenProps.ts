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
import type { NotNarrowedNote, RuleResult, RuleSpec } from '../rules/types';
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
    sheets: [{ name: sheet, visibility: 'visible', cells: [num('A1'), fx('B1'), fx('C1'), fx('D1')] }],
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

type Status = 'holds' | 'broken' | 'cantTest' | 'notRun' | 'unchecked';
const STATUSES: readonly Status[] = ['holds', 'broken', 'cantTest', 'notRun', 'unchecked'];
const NOTES: readonly (NotNarrowedNote | null)[] = [null, 'noNarrowing', 'capRanOut', 'pairNotNarrowed'];

function entryOf(id: number, sheet: string, status: Status, note: NotNarrowedNote | null, tried: number): RuleEntry {
  const rule = { id, revision: 0, spec: dir(sheet, 'B1') };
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
      result = {
        ...base,
        status: 'broken',
        broken: {
          cell: { sheet, address: 'B1' },
          inputs: [{ cell: { sheet, address: 'A1' }, value: 6 }],
          pair: { from: 5, raised: 6 },
          expected: { kind: 'notBelow', value: 9 },
          actual: { kind: 'number', value: 3 },
          ...(note === null ? {} : { note }),
        },
      };
      break;
    case 'cantTest':
      result = { ...base, status: 'cantTest', cantTest: { cells: [{ cell: { sheet, address: 'C1' }, reasons: [{ type: 'unparsable' }] }] } };
      break;
    case 'notRun':
      result = { ...base, status: 'notRun', notRun: { internal: true } };
      break;
  }
  return { rule, result };
}

interface Shared {
  sheet: string;
  statuses: Status[];
  note: NotNarrowedNote | null;
  tried: number;
  macros: boolean;
  lookup: boolean;
}

const arbShared: fc.Arbitrary<Shared> = fc.record({
  sheet: arbSafeText,
  statuses: fc.array(fc.constantFrom(...STATUSES), { minLength: 0, maxLength: 5 }),
  note: fc.constantFrom(...NOTES),
  tried: fc.integer({ min: 0, max: 2001 }),
  macros: fc.boolean(),
  lookup: fc.boolean(),
});

function entriesOf(s: Shared): RuleEntry[] {
  return s.statuses.map((status, i) => entryOf(i + 1, s.sheet, status, s.note, s.tried));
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
    onSwitch: none,
    onDetail: none,
    onFix: none,
    onSeeFindings: none,
    onAddRule: none,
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

// The Fix_Hints come from spec 2's `validateBinding` and `hintsFor`, on a Direction spec whose Input cell
// is typed text that is no address, so the typed Workbook_Data is in the hint.
const fix: fc.Arbitrary<ScreenCase> = fc.tuple(arbSafeText, arbSafeText).map(([sheet, typed]) => {
  const model = modelOf(sheet);
  const spec: RuleSpec = {
    kind: 'direction',
    input: { cell: { sheet, address: `${typed} x` }, probe },
    watched: { sheet, address: 'B1' },
  };
  const checked = validateBinding(spec, buildCellIndex(model));
  const hints = checked.ok ? [] : hintsFor(checked.issues, {});
  return {
    name: 'fix',
    allClear: false,
    element: createElement(FixScreen, {
      draft: { templateId: 'direction', slots: {}, editing: null },
      sheets: [sheet],
      hints,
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
  }),
}));

const detail: fc.Arbitrary<ScreenCase> = fc.tuple(arbSafeText, fc.constantFrom(...NOTES)).map(([sheet, note]) => {
  const model = modelOf(sheet);
  const rule = { id: 1, revision: 0, spec: dir(sheet, 'B1') };
  const entry = entryOf(1, sheet, 'broken', note, 40);
  const checked = validateBinding(rule.spec, buildCellIndex(model));
  const view = detailView(rule, entry.result, checked.ok ? checked.binding : undefined, noNumberFormats);
  if (view === null) throw new Error('the generated Broken result has no detail');
  return { name: 'detail', allClear: false, element: createElement(FindingDetail, { detail: view, onBack: none }) };
});

const toast: fc.Arbitrary<ScreenCase> = fc.constantFrom(...Object.values(TOAST_TEXT)).map((message) => ({
  name: 'toast',
  allClear: false,
  element: createElement(Toast, { message, id: 1, onDismiss: none }),
}));

const footer: fc.Arbitrary<ScreenCase> = fc.constant({ name: 'footer', allClear: false, element: createElement(FooterCredit) });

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
