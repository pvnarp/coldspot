import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { WorkbookService } from '../client/WorkbookService';
import type { WorkbookState } from '../client/workbookState';
import { validateBinding } from '../rules/binding/validate';
import { buildCellIndex } from '../rules/cellIndex';
import { noNumberFormats } from '../rules/number/source';
import { defaultCheckConfig } from '../rules/types';
import { buildRuleView } from '../rules/view/ruleView';
import type { SampleId } from '../samples/manifest';
import { hintsForLogged } from './fixHintsLogged';
import { PARAMETER_SLOTS, issuesOfDraft, presentedIssues, rangeFaultsOf } from './guided/fixCheck';
import { INITIAL_NAV, navReducer, screenFor } from './guided/navState';
import type { FixDraft, OpenResult } from './guided/navState';
import { draftForRule } from './guided/fixSlots';
import { keepListEntries } from './guided/templates';
import { macrosNotice, problemFor } from './guided/problems';
import type { Problem } from './guided/screenTypes';
import { SITE_CONFIG } from './guided/siteConfig';
import { useReducedMotion } from './guided/reducedMotion';
import { stepsFor } from './guided/stepTrack';
import { useGuidedRun } from './guided/useGuidedRun';
import { FindingsPanel } from './FindingsPanel';
import { MacrosWarning } from './parts/MacrosWarning';
import { ScreenFrame } from './parts/ScreenFrame';
import { FileExtrasContext, FileNameContext } from './parts/FileLine';
import type { FileExtras } from './parts/FileLine';
import { CheckingScreen } from './screens/CheckingScreen';
import { FixScreen } from './screens/FixScreen';
import { FooterCredit } from './screens/FooterCredit';
import { Landing, LANDING_FILE_INPUT_ID } from './screens/Landing';
import { SayScreen } from './screens/SayScreen';
import { TopBand } from './screens/TopBand';
import { useRules } from './useRules';
import type { RuleEntry } from '../rules/state/rulesState';
import { mapView } from '../rules/view/mapTiles';
import { testableCount } from '../rules/view/testableCount';
import { Overview } from './screens/Overview';
import { FindingDetail } from './screens/FindingDetail';
import { detailView } from '../rules/view/detailView';
import { meansSentence } from '../rules/view/verdictSentence';
import { plannedRuns } from '../rules/probe/plannedRuns';
import { toObserved } from '../rules/compare/observed';
import type { Observed } from '../rules/types';
import { ResultsView } from './screens/ResultsView';
import type { RuleSpec } from '../rules/types';
import { createDefaultService, useWorkbookService } from './useWorkbookService';

export interface AppProps {
  /** Makes the service. A test gives one with fake workers. */
  createService?: () => WorkbookService;
}

const NO_ENTRIES: readonly RuleEntry[] = [];

function formulaCellTotal(state: WorkbookState): number {
  if (state.current === null) return 0;
  return state.current.summary.sheets.reduce((sum, sheet) => sum + sheet.formulaCellCount, 0);
}

// How an open that has ended turned out. A rejection and an engine failure are both `rejected`.
function resultOf(state: WorkbookState): OpenResult {
  if (state.rejection !== null || state.engineFailure !== null || state.current === null) return 'rejected';
  return formulaCellTotal(state) === 0 ? 'no_formulas' : 'loaded';
}

// The File_Problem of the state, in the order of `screenFor` rows 1 and 4 (Requirement 4).
function problemOf(state: WorkbookState): Problem | null {
  if (state.engineFailure !== null) return problemFor(state.engineFailure);
  if (state.rejection !== null) return problemFor(state.rejection);
  if (state.current !== null && formulaCellTotal(state) === 0) return problemFor('no_formulas');
  return null;
}

// A drop outside the Drop_Zone is ignored: the browser would otherwise open the file in the tab.
function ignoreDrop(event: Event): void {
  event.preventDefault();
}

// Mounts the guided frame (Top_Band, the current Screen, Footer_Credit) and passes the service state
// down. No spreadsheet logic lives here: the parsing and the evaluation run in the workers, so the
// page stays responsive during a load.
export function App({ createService = createDefaultService }: AppProps): React.JSX.Element {
  const { state, loading, openFiles, openSample, runScenario, readState, watchState } = useWorkbookService(createService);
  const rules = useRules({ state, runScenario, readState, watchState });
  const [nav, dispatch] = useReducer(navReducer, INITIAL_NAV);
  const reduced = useReducedMotion();
  const guided = useGuidedRun({
    workbook: { state, loading, openSample },
    rules: { rules: rules.rules, start: rules.start, startWith: rules.startWith },
    dispatchNav: dispatch,
    reduced,
  });
  // The service state when the open started. The open has ended once the service is idle and the
  // state is a newer object than this one.
  const startState = useRef<WorkbookState | null>(null);
  // The Recheck_Row (task 14.2; design "Recheck"): the specs of this visit, copied when the file is
  // dropped, and the carry that waits until the rules store holds the new workbook.
  const recheckSpecs = useRef<readonly RuleSpec[] | null>(null);
  const carryWaiting = useRef<{ key: object; specs: readonly RuleSpec[] } | null>(null);
  const recheckRun = useRef<{ key: object; id: number } | null>(null);
  // True when the latest open was a drop on the Fixed it? row. Only then does the row show the
  // File_Problem of `state.rejection`; a rejected open from Step 1 or a sample shows it on the Landing.
  const [lastOpenWasRecheck, setLastOpenWasRecheck] = useState(false);

  const screen = screenFor(state, rules.rules, nav);

  // The "Overview first" effect (task 12.1; Requirement 8, criterion 6; design "Overview first after
  // every run"). It remembers the running Check and its workbook key. When the Check is gone it says
  // `checkEnded` once for that id, unless the workbook was replaced, which drops the Check without
  // an end. The ref is cleared on the first run, so React StrictMode's repeated effects add no second
  // dispatch, and the reducer ignores a repeated id anyway.
  const runningCheck = useRef<{ id: number; key: object | null } | null>(null);
  useEffect(() => {
    const check = rules.rules.check;
    if (check !== null) {
      runningCheck.current = { id: check.id, key: rules.rules.workbookKey };
      return;
    }
    const seen = runningCheck.current;
    if (seen === null) return;
    runningCheck.current = null;
    // A replaced workbook can end the Check through spec 2's stale-check guard before the rules
    // store sees `workbookChanged`, so the live model is compared as well.
    const live = state.current === null ? null : state.current.model;
    if (seen.key === rules.rules.workbookKey && seen.key === live) dispatch({ type: 'checkEnded', id: seen.id });
  }, [rules.rules, state]);

  // The page ignores a drop anywhere, including on body and html below the page element.
  useEffect(() => {
    window.addEventListener('dragover', ignoreDrop);
    window.addEventListener('drop', ignoreDrop);
    return () => {
      window.removeEventListener('dragover', ignoreDrop);
      window.removeEventListener('drop', ignoreDrop);
    };
  }, []);

  // Settles an open that has ended: says `openEnded` once and carries the Recheck_Row's rules. It runs
  // from the effect below and, first, from a Step choice (`onStep`). The effect runs a macrotask after
  // the commit that shows the File_Problem or the loaded workbook, and a Step the user chose in that
  // gap used to be overwritten by the late `openEnded` (spec 3, Requirement 1, criterion 6;
  // `App.openRace.test.tsx`). Settling before the choice keeps the order: open ended, then the choice.
  const settledFor = useRef<WorkbookState | null>(null);
  const settleOpen = useCallback((): void => {
    if (nav.pendingOpen === null || loading) return;
    if (startState.current !== null && state === startState.current) return;
    // The effect that follows a Step choice still holds the render from before the choice. It must not
    // say `openEnded` a second time for the same ended open, after the user's choice.
    if (settledFor.current === state) return;
    settledFor.current = state;
    const before = startState.current;
    const pending = nav.pendingOpen;
    startState.current = null;
    dispatch({ type: 'openEnded', result: resultOf(state) });
    // An open that leaves the workbook model as it was (a rejection or a partial replacement).
    const kept =
      before !== null && before.current !== null && state.current !== null && before.current.model === state.current.model;
    if (pending === 'recheck') {
      const specs = recheckSpecs.current;
      recheckSpecs.current = null;
      // Only a load with a Formula_Cell that replaced the model carries the rules. A rejection or a
      // file with no formulas drops the copy (Requirement 12, criteria 11 and 12).
      if (specs !== null && resultOf(state) === 'loaded' && state.current !== null && !kept) {
        carryWaiting.current = { key: state.current.model, specs };
      }
    }
  }, [nav.pendingOpen, loading, state]);
  useEffect(settleOpen, [settleOpen]);
  // The reducer applies `openEnded` before the choice. A second `openEnded` finds no pending open.
  const onStep = useCallback(
    (step: 1 | 2 | 3): void => {
      settleOpen();
      dispatch({ type: 'stepChosen', step });
    },
    [settleOpen],
  );

  const onOpenFiles = useCallback(
    (files: File[]): void => {
      startState.current = readState();
      setLastOpenWasRecheck(false);
      dispatch({ type: 'openStarted', kind: 'file' });
      openFiles(files);
    },
    [openFiles, readState],
  );
  const onRecheck = useCallback(
    (files: File[]): void => {
      const before = readState();
      if (before.current === null) return;
      recheckSpecs.current = rules.rules.rules.map((e) => e.rule.spec);
      carryWaiting.current = null;
      recheckRun.current = null;
      startState.current = before;
      setLastOpenWasRecheck(true);
      dispatch({ type: 'openStarted', kind: 'recheck' });
      openFiles(files);
    },
    [openFiles, readState, rules.rules.rules],
  );
  const carryTo = rules.carryTo;
  const startCheck = rules.start;
  // Carry the copied rules to the new workbook once the rules store holds it, then start one Check.
  // The Check is started from an effect, so it can start and end before React renders it, and the
  // "Overview first" effect above would then never see it run. `recheckRun` remembers the check id
  // the store will give it, and the effect below says `checkEnded` for it.
  useEffect(() => {
    const run = recheckRun.current;
    if (run !== null) {
      const live = state.current === null ? null : state.current.model;
      if (live !== run.key || rules.rules.workbookKey !== run.key) {
        recheckRun.current = null;
      } else if (rules.rules.check === null && rules.rules.nextCheckId > run.id) {
        recheckRun.current = null;
        dispatch({ type: 'checkEnded', id: run.id });
      }
    }
    const waiting = carryWaiting.current;
    if (waiting === null) return;
    const live = state.current === null ? null : state.current.model;
    if (live !== waiting.key) {
      carryWaiting.current = null;
      return;
    }
    if (rules.rules.workbookKey !== waiting.key || rules.rules.check !== null) return;
    carryWaiting.current = null;
    if (waiting.specs.length === 0) {
      // Nothing to check: the recheck shows the Overview of the new workbook (Requirement 12.8).
      dispatch({ type: 'viewChosen', view: 'overview' });
      return;
    }
    recheckRun.current = { key: waiting.key, id: rules.rules.nextCheckId };
    carryTo(waiting.key, waiting.specs);
    startCheck();
  }, [rules.rules, state, carryTo, startCheck]);
  const onOpenSample = useCallback(
    (id: SampleId): void => {
      startState.current = readState();
      setLastOpenWasRecheck(false);
      dispatch({ type: 'openStarted', kind: 'sample' });
      openSample(id);
    },
    [openSample, readState],
  );
  // The Run_Sample_Button: the same open bookkeeping as the other opens, then the Guided_Run.
  const run = guided.run;
  const onRunSample = useCallback((): void => {
    startState.current = readState();
    setLastOpenWasRecheck(false);
    run();
  }, [run, readState]);

  const steps = stepsFor(state, rules.rules, nav);
  // The Landing shows for Step 1, a load in flight and every File_Problem, also over a loaded
  // workbook: a rejection keeps that workbook, its Rules and results in the stores (Requirement 4,
  // criterion 7), and the File_Problem shows on the Landing.
  const onLanding = screen === 'landing' || screen === 'loading' || screen === 'file_problem';
  const openKind: 'file' | 'sample' = nav.pendingOpen === 'sample' || nav.pendingOpen === 'guided' ? 'sample' : 'file';
  let body: React.JSX.Element;
  const landingMacros = state.current === null ? null : macrosNotice(state.current.findings);
  // The Say_Screen and the Fix_Screen (tasks 9.4 and 10.3). Their state is keyed by the workbook
  // model, so a new workbook starts them afresh.
  const sayHost = screen === 'say' && state.current !== null && formulaCellTotal(state) > 0;
  const fixHost = screen === 'fix' && state.current !== null && formulaCellTotal(state) > 0;
  const fixDraft = fixHost && nav.view.step === 2 ? nav.view.fix : null;
  const model = state.current === null ? null : state.current.model;
  const generation = useRef<{ model: object | null; count: number }>({ model, count: 0 });
  if (generation.current.model !== model) generation.current = { model, count: generation.current.count + 1 };
  // Until the rules store holds this workbook, no Rules of the one before are shown.
  const syncing = rules.rules.workbookKey !== model;
  const cellIndex = useMemo(() => (model === null ? null : buildCellIndex(model)), [model]);
  const sheetNames = useMemo(() => (model === null ? [] : model.sheets.map((s) => s.name)), [model]);
  // The Fix_Screen's hints come from spec 2's `validateBinding`, run again for the draft as it stands
  // (Requirement 7, criteria 10 and 12). A rule being changed keeps its list entries, merged before the check.
  const fixOriginal =
    fixDraft === null || fixDraft.editing === null || syncing
      ? undefined
      : rules.rules.rules.find((e) => e.rule.id === fixDraft.editing)?.rule.spec;
  const fixIssues = useMemo(
    () => (fixDraft !== null && cellIndex !== null ? issuesOfDraft(fixDraft, fixOriginal, cellIndex) : []),
    [fixDraft, fixOriginal, cellIndex],
  );
  const fixPresented = useMemo(
    () => presentedIssues(fixIssues, fixDraft === null ? {} : fixDraft.slots),
    [fixIssues, fixDraft],
  );
  const fixHints = useMemo(() => hintsForLogged(fixPresented, PARAMETER_SLOTS), [fixPresented]);
  const fixSubjects = useMemo(() => fixPresented.map((issue) => issue.subject), [fixPresented]);
  const fixFields = useMemo(
    () => rangeFaultsOf(fixIssues, fixDraft === null ? {} : fixDraft.slots),
    [fixIssues, fixDraft],
  );
  // What the Say_Screen shows on its next mount after the Fix_Screen: the draft's template, with the
  // text kept on Back and cleared after an add, and the Toast after an add.
  const [back, setBack] = useState<{ draft: FixDraft; added: boolean } | null>(null);
  useEffect(() => {
    if (screen === 'say' && back !== null) setBack(null);
  }, [screen, back]);
  // "Fix this rule" on the Overview (task 13.10): the Say_Screen opens with the rule's own values in
  // its template form, and "Add rule" there calls `change` for it. A sheet the workbook lacks is left
  // out, so the form falls back to its first sheet.
  const openRuleToFix = (id: number): void => {
    const entry = rules.rules.rules.find((e) => e.rule.id === id);
    if (entry !== undefined) {
      setBack({ draft: draftForRule(entry.rule.spec, id, sheetNames), added: false });
    }
    dispatch({ type: 'stepChosen', step: 2 });
  };
  // The Overview (task 13.10) leaves the bridge. Counts and map are made from what the page holds,
  // with no worker call. Until the rules store holds this workbook, no Rules of the one before show.
  const loaded = state.current;
  const recheckProblem: Problem | null =
    lastOpenWasRecheck && state.rejection !== null ? problemFor(state.rejection) : null;
  const overviewEntries = syncing ? NO_ENTRIES : rules.rules.rules;
  const showOverview = !onLanding && (screen === 'overview' || screen === 'all_clear') && loaded !== null;
  const overviewData = useMemo(() => {
    if (!showOverview || loaded === null) return null;
    const counts = testableCount(loaded.model, loaded.findings);
    return { counts, map: mapView(loaded.model, loaded.findings, overviewEntries, counts) };
  }, [showOverview, loaded, overviewEntries]);
  const overviewScreen =
    showOverview && loaded !== null && overviewData !== null ? (
      <Overview
        model={loaded.model}
        findings={loaded.findings}
        entries={overviewEntries}
        counts={overviewData.counts}
        map={overviewData.map}
        macros={macrosNotice(loaded.findings)}
        recheck={{ busy: loading, problem: recheckProblem, onOpen: onRecheck }}
        onSwitch={(view) => dispatch({ type: 'viewChosen', view })}
        onDetail={(id) => dispatch({ type: 'detailOpened', id })}
        onFix={openRuleToFix}
        onSeeFindings={() => dispatch({ type: 'viewChosen', view: 'findings' })}
        onAddRule={() => dispatch({ type: 'stepChosen', step: 2 })}
        onTryAnother={() => onStep(1)}
      />
    ) : null;
  const showResults = !onLanding && screen === 'findings' && loaded !== null;
  const resultsScreen =
    showResults && loaded !== null ? (
      <ResultsView
        model={loaded.model}
        findings={loaded.findings}
        partialLoad={state.partialLoad}
        entries={overviewEntries}
        macros={macrosNotice(loaded.findings)}
        recheck={{ busy: loading, problem: recheckProblem, onOpen: onRecheck }}
        onSwitch={(view) => dispatch({ type: 'viewChosen', view })}
        onDetail={(id) => dispatch({ type: 'detailOpened', id })}
        onFix={openRuleToFix}
        onAddRule={() => dispatch({ type: 'stepChosen', step: 2 })}
      />
    ) : null;
  // The Finding_Detail (task 16.7) leaves the bridge. It shows the Broken result of the rule the view
  // names; `screenFor` row 7 gives `detail` only while that rule is Broken, so a changed or removed rule
  // shows the Results_View instead (Requirement 13, criterion 16). For a Bounds or Totals result the
  // before side needs the Watched_Cell's output at load: one scenario with no inputs written. For a
  // Bounds result this is the same request the Baseline_Run of the Check sends. For a Totals result it
  // is not: the Totals Baseline_Run also requests every Row_Cell, and this read asks for the
  // Total_Cell only (design, task 16.5).
  const detailId = nav.view.step === 3 && typeof nav.view.view === 'object' ? nav.view.view.detail : null;
  const detailEntry =
    screen === 'detail' && detailId !== null && !syncing ? rules.rules.rules.find((e) => e.rule.id === detailId) : undefined;
  const detailRule = detailEntry === undefined ? null : detailEntry.rule;
  const detailResult = detailEntry === undefined ? null : detailEntry.result;
  const [loadOutput, setLoadOutput] = useState<{ rule: object; result: object; observed: Observed } | null>(null);
  useEffect(() => {
    if (detailRule === null || detailResult === null || detailResult.broken === undefined) return undefined;
    if (detailRule.spec.kind !== 'bounds' && detailRule.spec.kind !== 'totals') return undefined;
    const { sheet, address } = detailResult.broken.cell;
    let cancelled = false;
    runScenario({ inputs: [], outputs: [{ sheet, address }] })
      .then((outcome) => {
        const first = outcome.results[0];
        if (cancelled || first === undefined) return;
        const observed = toObserved(first);
        if (observed !== 'cannotTest') setLoadOutput({ rule: detailRule, result: detailResult, observed });
      })
      .catch(() => {
        // No load output: the before side then holds no value for the Watched_Cell. Nothing is logged.
      });
    return () => {
      cancelled = true;
    };
  }, [detailRule, detailResult, runScenario]);
  const detailScreen = ((): React.JSX.Element | null => {
    if (onLanding || detailRule === null || detailResult === null || cellIndex === null) return null;
    const checked = validateBinding(detailRule.spec, cellIndex);
    const load =
      loadOutput !== null && loadOutput.rule === detailRule && loadOutput.result === detailResult ? loadOutput.observed : undefined;
    const view = detailView(detailRule, detailResult, checked.ok ? checked.binding : undefined, noNumberFormats, load);
    if (view === null) return null;
    const means = state.current === null ? null : meansSentence(detailRule, detailResult, view, state.current.model);
    return (
      <FindingDetail
        key={`${detailRule.id}:${detailRule.revision}`}
        detail={view}
        means={means}
        onBack={() => dispatch({ type: 'viewChosen', view: 'findings' })}
      />
    );
  })();
  const guidedFirst = guided.filling && !syncing ? rules.rules.rules[0] : undefined;
  const guidedDraft =
    guidedFirst === undefined ? null : draftForRule(guidedFirst.rule.spec, guidedFirst.rule.id, sheetNames);
  const guidedBody = fixHost && fixDraft !== null && state.current !== null ? (
    <FixScreen
      key={generation.current.count}
      draft={fixDraft}
      sheets={sheetNames}
      hints={fixHints}
      subjects={fixSubjects}
      fields={fixFields}
      onEdit={(draft) =>
        dispatch({ type: 'fixNeeded', draft, issues: cellIndex === null ? [] : issuesOfDraft(draft, fixOriginal, cellIndex) })
      }
      onAdd={(spec) => {
        const whole = fixOriginal === undefined ? spec : keepListEntries(fixOriginal, spec);
        if (fixDraft.editing !== null && fixOriginal !== undefined) rules.change(fixDraft.editing, whole);
        else rules.add(whole);
        setBack({ draft: { templateId: fixDraft.templateId, slots: {}, editing: null }, added: true });
        // `stepChosen` 2, not `fixCleared`: after a rejected open the view is Step 1, which `fixCleared` ignores.
        dispatch({ type: 'stepChosen', step: 2 });
      }}
      onBack={() => {
        setBack({ draft: fixDraft, added: false });
        dispatch({ type: 'stepChosen', step: 2 });
      }}
    />
  ) : sayHost && state.current !== null ? (
    <SayScreen
      key={`${generation.current.count}-${guided.filling ? 'filled' : 'own'}`}
      model={state.current.model}
      entries={syncing ? NO_ENTRIES : rules.rules.rules}
      findings={state.current.findings}
      checking={rules.rules.check !== null}
      macros={macrosNotice(state.current.findings)}
      draft={back !== null ? back.draft : guidedDraft}
      filledNote={guided.filling}
      justAdded={back !== null && back.added}
      onAdd={rules.add}
      onChange={rules.change}
      onRemove={rules.remove}
      onCheck={() => {
        // Both guards (26.3): no start while the sample run holds Step 2 or a Check is running.
        if (guided.filling || rules.rules.check !== null) return;
        rules.start();
        dispatch({ type: 'stepChosen', step: 3 });
      }}
      onFix={(draft, issues) => dispatch({ type: 'fixNeeded', draft, issues })}
    />
  ) : undefined;
  // The Checking_Screen (task 12.1) leaves the bridge. Its running line is the Rule_Sentence, or
  // "Rule {id}" when the binding does not resolve, as `RulesPanel` shows it. No result is read.
  const check = rules.rules.check;
  // The second number of the count line: the sum of the planned runs of the rules being checked. A
  // rule whose binding does not resolve sends no run, so it adds none.
  const checkIds = check === null ? null : check.ruleIds;
  const plannedTotal = useMemo(() => {
    if (checkIds === null || cellIndex === null) return 0;
    let sum = 0;
    for (const id of checkIds) {
      const entry = rules.rules.rules.find((e) => e.rule.id === id);
      if (entry === undefined) continue;
      const resolved = validateBinding(entry.rule.spec, cellIndex);
      if (resolved.ok) sum += plannedRuns(resolved.binding, defaultCheckConfig.probeBudget);
    }
    return sum;
  }, [checkIds, cellIndex, rules.rules.rules]);
  let checkingScreen: React.ReactNode = null;
  if (screen === 'checking' && check !== null && cellIndex !== null && !syncing) {
    const entry = check.running === null ? undefined : rules.rules.rules.find((e) => e.rule.id === check.running);
    let runningSentence: string | null = null;
    if (entry !== undefined) {
      const resolved = validateBinding(entry.rule.spec, cellIndex);
      const view = buildRuleView(entry.rule, null, resolved.ok ? resolved.binding : undefined, [], noNumberFormats);
      runningSentence = view.sentence ?? `Rule ${entry.rule.id}`;
    }
    checkingScreen = (
      <CheckingScreen
        finished={check.finished}
        total={check.ruleIds.length}
        runningSentence={runningSentence}
        budget={defaultCheckConfig.probeBudget}
        planned={plannedTotal}
        triedDone={rules.rules.rules.reduce((n, e) => n + (e.result === null ? 0 : e.result.scenariosTried), 0)}
        ruleTried={check.scenarios !== undefined && check.scenarios.id === check.running ? check.scenarios.tried : 0}
        reduced={reduced}
      />
    );
  }
  // The loaded workbook's file name (spec 1, Requirement 1.4), one line above every Step 2 and Step 3
  // Screen. On the Landing it shows only with the kept workbook's Findings under a File_Problem, so the
  // name stays next to what it names; the File_Problem text itself holds no file name (spec 3, 4.9).
  const nameOf = (fileName: string): React.JSX.Element => (
    <p className="workbook-name" data-workbook>
      {fileName}
    </p>
  );
  const fileLineName =
    !onLanding && state.current !== null && formulaCellTotal(state) > 0 ? state.current.summary.fileName : null;
  if (onLanding) {
    const busy = screen === 'loading' ? openKind : null;
    body = (
      <>
        <Landing
          problem={screen === 'file_problem' ? problemOf(state) : null}
          busy={busy}
          config={SITE_CONFIG}
          onOpenFiles={onOpenFiles}
          onOpenSample={onOpenSample}
          problemDetail={
            /* A loaded workbook with no formulas keeps its name, Macros_Warning and Findings with the
               File_Problem (spec 3, 4.3 and 4.4; spec 1, 14.1), inside the card (C2), because Steps 2
               and 3 are locked for it. */
            screen === 'file_problem' && state.current !== null ? (
              <div className="problem-detail">
                {nameOf(state.current.summary.fileName)}
                {landingMacros === null ? null : <MacrosWarning text={landingMacros} />}
                <FindingsPanel findings={state.current.findings} partialLoad={state.partialLoad} />
              </div>
            ) : undefined
          }
        />
        {/* A partial first load leaves no workbook, so the Landing shows its entry (spec 1, 3.9 and 14.6). */}
        {screen === 'file_problem' && state.current !== null ? null : state.partialLoad === null ? null : (
          <FindingsPanel findings={null} partialLoad={state.partialLoad} />
        )}
      </>
    );
  } else if (checkingScreen !== null) {
    body = <>{checkingScreen}</>;
  } else if (overviewScreen !== null) {
    body = overviewScreen;
  } else if (resultsScreen !== null) {
    body = resultsScreen;
  } else if (detailScreen !== null) {
    body = detailScreen;
  } else if (guidedBody !== undefined) {
    // A partial load that kept a workbook still shows its entry above the Step 2 Screen (spec 1, 3.9 and
    // 14.6). The slot is always present, so the Screen below keeps its state when the entry comes or goes.
    body = (
      <>
        {state.partialLoad === null ? null : <FindingsPanel findings={null} partialLoad={state.partialLoad} />}
        {guidedBody}
      </>
    );
  } else {
    // Only the moment before the rules store holds a new workbook reaches here: nothing is drawn.
    body = <></>;
  }

  const ruleCount = syncing ? 0 : rules.rules.rules.length;
  // The muted detail and the "Change" link of the file line (delta 4.3): one sheet by name, else the count.
  const fileExtras = useMemo(
    (): FileExtras => {
      const sheets = state.current === null ? [] : state.current.summary.sheets;
      const cells = sheets.reduce((sum, sheet) => sum + sheet.formulaCellCount, 0);
      const first = sheets[0];
      const where = sheets.length === 1 && first !== undefined ? first.name : `${sheets.length} sheets`;
      return {
        detail: sheets.length === 0 ? null : `${where}, ${cells} formula ${cells === 1 ? 'cell' : 'cells'}`,
        onChange: () => onStep(1),
      };
    },
    [state, onStep],
  );
  const stepLines: Partial<Record<1 | 2 | 3, string>> = {};
  if (state.current !== null && formulaCellTotal(state) > 0) stepLines[1] = state.current.summary.fileName;
  if (ruleCount > 0) stepLines[2] = `${ruleCount} ${ruleCount === 1 ? 'rule' : 'rules'}`;

  return (
    <div className="app-page">
      <TopBand
        steps={steps}
        onStep={onStep}
        lines={stepLines}
        {...(onLanding
          ? {
              runSample: { onRun: onRunSample, disabled: guided.disabled, heat: screen !== 'file_problem' },
              ownWorkbook: { inputId: LANDING_FILE_INPUT_ID, busy: screen === 'loading' },
            }
          : {})}
      />
      <FileNameContext.Provider value={fileLineName}>
        <FileExtrasContext.Provider value={fileExtras}>
          <ScreenFrame screen={screen} boundaryKey={onLanding ? 'landing' : 'screen'}>
            {body}
          </ScreenFrame>
        </FileExtrasContext.Provider>
      </FileNameContext.Provider>
      <FooterCredit onStart={() => onStep(1)} />
    </div>
  );
}
