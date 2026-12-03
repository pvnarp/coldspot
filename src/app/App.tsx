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
import { LegacyBody } from './LegacyBody';
import { MacrosWarning } from './parts/MacrosWarning';
import { ScreenFrame } from './parts/ScreenFrame';
import { CheckingScreen } from './screens/CheckingScreen';
import { FixScreen } from './screens/FixScreen';
import { FooterCredit } from './screens/FooterCredit';
import { Landing } from './screens/Landing';
import { SayScreen } from './screens/SayScreen';
import { TopBand } from './screens/TopBand';
import { useRules } from './useRules';
import type { RuleEntry } from '../rules/state/rulesState';
import { mapView } from '../rules/view/mapTiles';
import { testableCount } from '../rules/view/testableCount';
import { Overview } from './screens/Overview';
import { FindingDetail } from './screens/FindingDetail';
import { detailView } from '../rules/view/detailView';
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
// page stays responsive during a load. Screens that later tasks build still render the temporary
// bridge, `LegacyBody`.
export function App({ createService = createDefaultService }: AppProps): React.JSX.Element {
  const { state, loading, openFiles, openSample, runScenario, readState, watchState } = useWorkbookService(createService);
  const rules = useRules({ state, runScenario, readState, watchState });
  const [nav, dispatch] = useReducer(navReducer, INITIAL_NAV);
  const guided = useGuidedRun({
    workbook: { state, loading, openSample },
    rules: { rules: rules.rules, start: rules.start },
    dispatchNav: dispatch,
  });
  // The service state when the open started. The open has ended once the service is idle and the
  // state is a newer object than this one.
  const startState = useRef<WorkbookState | null>(null);
  // Whether a workbook was loaded when the pending open started. It decides the screen for every
  // outcome of that open, so a rejected or partial retry never passes through the Landing.
  const [hadWorkbook, setHadWorkbook] = useState(false);
  // Whether the last settled Screen was the Say_Screen or the Fix_Screen (tasks 9.4 and 10.3); see `sayHost`.
  const sayBefore = useRef(false);
  const fixBefore = useRef(false);
  // The draft the Fix_Screen last showed, kept while a rejected or partial open leaves `nav` on Step 1.
  const lastFix = useRef<FixDraft | null>(null);
  // The Recheck_Row (task 14.2; design "Recheck"): the specs of this visit, copied when the file is
  // dropped, and the carry that waits until the rules store holds the new workbook.
  const recheckSpecs = useRef<readonly RuleSpec[] | null>(null);
  const carryWaiting = useRef<{ key: object; specs: readonly RuleSpec[] } | null>(null);
  const recheckRun = useRef<{ key: object; id: number } | null>(null);

  const screen = screenFor(state, rules.rules, nav);
  const reduced = useReducedMotion();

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

  useEffect(() => {
    if (nav.pendingOpen === null || loading) return;
    if (startState.current !== null && state === startState.current) return;
    const before = startState.current;
    const pending = nav.pendingOpen;
    startState.current = null;
    dispatch({ type: 'openEnded', result: resultOf(state) });
    // The Fix_Screen holds the page through an open that leaves the workbook model as it was (a
    // rejection or a partial replacement): put Step 2 and the draft back, so Back and Add rule
    // keep working and the draft is not lost (PR #92 findings 1 and 2).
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
    const draft = lastFix.current;
    if (kept && pending !== 'recheck' && state.engineFailure === null && fixBefore.current && draft !== null) {
      dispatch({ type: 'fixNeeded', draft, issues: [] });
    }
  }, [nav.pendingOpen, loading, state]);

  const onOpenFiles = useCallback(
    (files: File[]): void => {
      startState.current = readState();
      setHadWorkbook(startState.current.current !== null);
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
      setHadWorkbook(true);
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
      setHadWorkbook(startState.current.current !== null);
      dispatch({ type: 'openStarted', kind: 'sample' });
      openSample(id);
    },
    [openSample, readState],
  );
  // The Run_Sample_Button: the same open bookkeeping as the other opens, then the Guided_Run.
  const run = guided.run;
  const onRunSample = useCallback((): void => {
    startState.current = readState();
    setHadWorkbook(startState.current.current !== null);
    run();
  }, [run, readState]);

  const steps = stepsFor(state, rules.rules, nav);
  // A load that replaces a loaded workbook keeps the bridge on screen, so the rule editors keep
  // their unfinished drafts if the open is rejected (PR #53 decision). The first load shows the Landing.
  // The screen is decided by whether a workbook was loaded before the open: while an open is pending
  // over a loaded workbook, every outcome (rejected, partial, loaded) keeps the bridge mounted.
  const replacing = nav.pendingOpen !== null && hadWorkbook;
  // A rejection that leaves the loaded workbook in place (Requirement 4, criterion 7) keeps the bridge
  // too, with the File_Problem inside it, so unfinished rule drafts survive. Every other File_Problem
  // (no workbook, an Engine_Failure, a workbook with no formulas) shows on the Landing (task 7.1).
  const keptByRejection = screen === 'file_problem' && state.current !== null && state.rejection !== null;
  const onLanding =
    !replacing &&
    (screen === 'landing' ||
      (screen === 'loading' && state.current === null) ||
      (screen === 'file_problem' && !keptByRejection));
  const openKind: 'file' | 'sample' = nav.pendingOpen === 'sample' || nav.pendingOpen === 'guided' ? 'sample' : 'file';
  const bridgeProblem: Problem | null =
    state.engineFailure !== null
      ? problemFor(state.engineFailure)
      : state.rejection !== null
        ? problemFor(state.rejection)
        : null;
  let body: React.JSX.Element;
  const landingMacros = state.current === null ? null : macrosNotice(state.current.findings);
  // Task 9.4: the Say_Screen for Step 2. It also stays mounted through a replacement open and a
  // rejection that keeps the workbook, so unfinished rule drafts survive (PR #53, PR #89), and its
  // state is keyed by the workbook model, so a new workbook starts it afresh.
  const sayHost = !onLanding && state.current !== null && formulaCellTotal(state) > 0 && (screen === 'say' || ((replacing || keptByRejection) && sayBefore.current));
  // Task 10.3: the Fix_Screen is held the same way, so its typed text survives a rejected or partial open.
  const fixHost = !onLanding && state.current !== null && formulaCellTotal(state) > 0 && (screen === 'fix' || ((replacing || keptByRejection) && fixBefore.current));
  const fixNow = nav.view.step === 2 ? nav.view.fix : null;
  if (fixNow !== null) lastFix.current = fixNow;
  const fixDraft = fixHost ? (fixNow ?? lastFix.current) : null;
  useEffect(() => {
    // Remember whether the page was on the Say_Screen or the Fix_Screen. A load or a File_Problem in between keeps it.
    if (screen === 'say') sayBefore.current = true;
    else if (screen !== 'loading' && screen !== 'file_problem') sayBefore.current = false;
    if (screen === 'fix') fixBefore.current = true;
    else if (screen !== 'loading' && screen !== 'file_problem') fixBefore.current = false;
  }, [screen]);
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
  const fixHints = useMemo(
    () => hintsForLogged(presentedIssues(fixIssues, fixDraft === null ? {} : fixDraft.slots), PARAMETER_SLOTS),
    [fixIssues, fixDraft],
  );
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
        onSwitch={(view) => dispatch({ type: 'viewChosen', view })}
        onDetail={(id) => dispatch({ type: 'detailOpened', id })}
        onFix={openRuleToFix}
        onSeeFindings={() => dispatch({ type: 'viewChosen', view: 'findings' })}
        onAddRule={() => dispatch({ type: 'stepChosen', step: 2 })}
      />
    ) : null;
  const showResults = !onLanding && screen === 'findings' && loaded !== null;
  const recheckProblem: Problem | null = state.rejection !== null ? problemFor(state.rejection) : null;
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
      />
    ) : null;
  // The Finding_Detail (task 16.7) leaves the bridge. It shows the Broken result of the rule the view
  // names; `screenFor` row 7 gives `detail` only while that rule is Broken, so a changed or removed rule
  // shows the Results_View instead (Requirement 13, criterion 16). For a Bounds or Totals result the
  // before side needs the Watched_Cell's output at load: one scenario with no inputs written, the same
  // request the Baseline_Run of the Check sends (design, task 16.5).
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
    return (
      <FindingDetail key={`${detailRule.id}:${detailRule.revision}`} detail={view} onBack={() => dispatch({ type: 'viewChosen', view: 'findings' })} />
    );
  })();
  const guidedBody = fixHost && fixDraft !== null && state.current !== null ? (
    <FixScreen
      key={generation.current.count}
      draft={fixDraft}
      sheets={sheetNames}
      hints={fixHints}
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
      key={generation.current.count}
      model={state.current.model}
      entries={syncing ? NO_ENTRIES : rules.rules.rules}
      findings={state.current.findings}
      checking={rules.rules.check !== null}
      macros={macrosNotice(state.current.findings)}
      draft={back === null ? null : back.draft}
      justAdded={back !== null && back.added}
      onAdd={rules.add}
      onChange={rules.change}
      onRemove={rules.remove}
      onCheck={() => {
        rules.start();
        dispatch({ type: 'stepChosen', step: 3 });
      }}
      onFix={(draft, issues) => dispatch({ type: 'fixNeeded', draft, issues })}
    />
  ) : undefined;
  // The Checking_Screen (task 12.1) leaves the bridge. Its running line is the Rule_Sentence, or
  // "Rule {id}" when the binding does not resolve, as `RulesPanel` shows it. No result is read.
  const check = rules.rules.check;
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
        reduced={reduced}
      />
    );
  }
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
        />
        {/* A partial first load leaves no workbook, so the Landing shows its entry (spec 1, 3.9 and 14.6).
            A loaded workbook with no formulas keeps its Macros_Warning and Findings under the File_Problem
            (spec 3, 4.3 and 4.4; spec 1, 14.1), because Steps 2 and 3 are locked for it. */}
        {screen === 'file_problem' && state.current !== null ? (
          <>
            {landingMacros === null ? null : <MacrosWarning text={landingMacros} />}
            <FindingsPanel findings={state.current.findings} partialLoad={state.partialLoad} />
          </>
        ) : state.partialLoad === null ? null : (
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
  } else {
    body = (
      <LegacyBody
        state={state}
        loading={loading}
        busy={loading ? openKind : null}
        problem={bridgeProblem}
        macros={state.current === null ? null : macrosNotice(state.current.findings)}
        rules={rules}
        {...(guidedBody === undefined ? {} : { say: guidedBody })}
        onOpenFiles={onOpenFiles}
        onOpenSample={onOpenSample}
      />
    );
  }

  return (
    <div className="app-page">
      <TopBand
        steps={steps}
        onStep={(step) => dispatch({ type: 'stepChosen', step })}
        {...(onLanding
          ? { runSample: { onRun: onRunSample, disabled: guided.disabled, heat: screen !== 'file_problem' } }
          : {})}
      />
      <ScreenFrame screen={screen} boundaryKey={onLanding ? 'landing' : 'bridge'}>
        {body}
      </ScreenFrame>
      <FooterCredit />
    </div>
  );
}
