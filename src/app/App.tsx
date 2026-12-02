import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { WorkbookService } from '../client/WorkbookService';
import type { WorkbookState } from '../client/workbookState';
import type { SampleId } from '../samples/manifest';
import { INITIAL_NAV, navReducer, screenFor } from './guided/navState';
import type { OpenResult } from './guided/navState';
import { SITE_CONFIG } from './guided/siteConfig';
import { stepsFor } from './guided/stepTrack';
import { FindingsPanel } from './FindingsPanel';
import { LegacyBody } from './LegacyBody';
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

  const steps = stepsFor(state, rules.rules, nav);
  // A load that replaces a loaded workbook keeps the bridge on screen, so the rule editors keep
  // their unfinished drafts if the open is rejected (PR #53 decision). The first load shows the Landing.
  // The screen is decided by whether a workbook was loaded before the open: while an open is pending
  // over a loaded workbook, every outcome (rejected, partial, loaded) keeps the bridge mounted.
  const replacing = nav.pendingOpen !== null && hadWorkbook;
  const onLanding = !replacing && (screen === 'landing' || (screen === 'loading' && state.current === null));
  const openKind: 'file' | 'sample' = nav.pendingOpen === 'sample' ? 'sample' : 'file';
  let body: React.JSX.Element;
  if (onLanding) {
    const busy = screen === 'loading' ? openKind : null;
    body = (
      <>
        <Landing problem={null} busy={busy} config={SITE_CONFIG} onOpenFiles={onOpenFiles} onOpenSample={onOpenSample} />
        {/* A partial first load leaves no workbook, so the Landing shows its entry (spec 1, 3.9 and 14.6). */}
        {state.partialLoad === null ? null : <FindingsPanel findings={null} partialLoad={state.partialLoad} />}
      </>
    );
  } else {
    body = (
      <LegacyBody
        state={state}
        loading={loading}
        busy={loading ? openKind : null}
        rules={rules}
        onOpenFiles={onOpenFiles}
        onOpenSample={onOpenSample}
      />
    );
  }

  return (
    <div className="app-page">
      <TopBand steps={steps} onStep={(step) => dispatch({ type: 'stepChosen', step })} />
      <ScreenFrame screen={screen} boundaryKey={onLanding ? 'landing' : 'bridge'}>
        {body}
      </ScreenFrame>
      <FooterCredit />
    </div>
  );
}
