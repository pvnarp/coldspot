import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { WorkbookService } from '../client/WorkbookService';
import type { WorkbookState } from '../client/workbookState';
import type { SampleId } from '../samples/manifest';
import { INITIAL_NAV, navReducer, screenFor } from './guided/navState';
import type { OpenResult } from './guided/navState';
import { macrosNotice, problemFor } from './guided/problems';
import type { Problem } from './guided/screenTypes';
import { SITE_CONFIG } from './guided/siteConfig';
import { stepsFor } from './guided/stepTrack';
import { useGuidedRun } from './guided/useGuidedRun';
import { FindingsPanel } from './FindingsPanel';
import { LegacyBody } from './LegacyBody';
import { MacrosWarning } from './parts/MacrosWarning';
import { ScreenFrame } from './parts/ScreenFrame';
import { FooterCredit } from './screens/FooterCredit';
import { Landing } from './screens/Landing';
import { TopBand } from './screens/TopBand';
import { useRules } from './useRules';
import { createDefaultService, useWorkbookService } from './useWorkbookService';

export interface AppProps {
  /** Makes the service. A test gives one with fake workers. */
  createService?: () => WorkbookService;
}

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

  const screen = screenFor(state, rules.rules, nav);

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
    startState.current = null;
    dispatch({ type: 'openEnded', result: resultOf(state) });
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
  } else {
    body = (
      <LegacyBody
        state={state}
        loading={loading}
        busy={loading ? openKind : null}
        problem={bridgeProblem}
        macros={state.current === null ? null : macrosNotice(state.current.findings)}
        rules={rules}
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
