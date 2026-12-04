// A host for `useGuidedRun` (spec 3, task 7.3 and 7.4). It uses the real `useRules` and the real
// `workbookReducer`, and a fake workbook source that the test settles by hand, so no worker and no
// network is involved. Limit: the scenario port is a fake over a plain-data sheet function.
import { useEffect, useReducer, useRef, useState } from 'react';
import { initialWorkbookState, workbookReducer } from '../client/workbookState';
import type { LoadedWorkbook, WorkbookEvent, WorkbookState } from '../client/workbookState';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import { summarize } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import { HERO_SAMPLE_ID } from '../samples/manifest';
import type { SampleId } from '../samples/manifest';
import { INITIAL_NAV, navReducer } from '../app/guided/navState';
import type { NavEvent, NavState } from '../app/guided/navState';
import { useGuidedRun } from '../app/guided/useGuidedRun';
import type { GuidedRun } from '../app/guided/useGuidedRun';
import { useRules } from '../app/useRules';
import type { RulesHook, StartOptions } from '../app/useRules';
import { FakeScenarioPort } from './fakeScenarioPort';

/** A model that holds the cells of the Hero_Sample's bundled rule. */
export function heroModel(fileName = 'hero.xlsx'): WorkbookModel {
  const num = (address: string, value: number): WorkbookModel['sheets'][number]['cells'][number] => ({
    address,
    kind: 'constant',
    value: { type: 'number', value },
  });
  return {
    fileName,
    date1904: false,
    sheets: [
      {
        name: 'Tracker',
        visibility: 'visible',
        cells: [num('B19', 1), num('B20', 2), num('B21', 3), { address: 'M21', kind: 'formula', formula: 'B19+B20+B21' }],
      },
    ],
    names: [],
    externalLinks: [],
  };
}

export function loadedOf(model: WorkbookModel, sampleId?: SampleId): LoadedWorkbook {
  const base = { summary: summarize(model), findings: [], model };
  return sampleId === undefined ? base : { ...base, sampleId };
}

/** The fake workbook source. Events are dispatched through the real `workbookReducer`. */
export class FakeSource {
  state: WorkbookState = initialWorkbookState;
  /** Every sample id asked for, in order. */
  readonly requests: SampleId[] = [];
  private readonly listeners = new Set<(state: WorkbookState) => void>();

  dispatch = (event: WorkbookEvent): void => {
    this.state = workbookReducer(this.state, event);
    for (const listener of [...this.listeners]) listener(this.state);
  };

  openSample = (id: SampleId): void => {
    this.requests.push(id);
    this.dispatch({ type: 'openStarted' });
  };

  readState = (): WorkbookState => this.state;

  watchState = (listener: (state: WorkbookState) => void): (() => void) => {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  };

  subscribe(listener: (state: WorkbookState) => void): () => void {
    return this.watchState(listener);
  }

  /** The open ends: the sample loads. */
  load(model: WorkbookModel, sampleId: SampleId = HERO_SAMPLE_ID): void {
    this.dispatch({ type: 'loaded', workbook: loadedOf(model, sampleId) });
  }
}

export interface Snapshot {
  guided: GuidedRun;
  rules: RulesHook;
  nav: NavState;
  navEvents: NavEvent[];
  /** Calls of `rules.start` or `rules.startWith` made by the Guided_Run, with the store seen at that moment. */
  starts: { workbookKeyWasModel: boolean; ruleCount: number; options?: StartOptions }[];
  scenarioRuns: number;
}

export interface HostProps {
  source: FakeSource;
  port: FakeScenarioPort;
  snapshot: { current: Snapshot | null };
  /** Reduced_Motion for the run. Default false. */
  reduced?: boolean;
  /** How long Step 2 is held before the Check (J1). Default 0, so a test need not wait. */
  holdMs?: number;
  /** The least time the Checking screen stays up (J1). Default 0. */
  checkingMinMs?: number;
}

export function GuidedHost({ source, port, snapshot, reduced = false, holdMs = 0, checkingMinMs = 0 }: HostProps): React.JSX.Element {
  const [state, setState] = useState<WorkbookState>(source.state);
  const [nav, dispatch] = useReducer(navReducer, INITIAL_NAV);
  const navEvents = useRef<NavEvent[]>([]);
  const starts = useRef<Snapshot['starts']>([]);
  useEffect(() => {
    setState(source.state);
    return source.subscribe(setState);
  }, [source]);
  const runScenario = async (request: ScenarioRequest): Promise<ScenarioOutcome> => {
    const result = await port.run(request);
    if (result.kind !== 'outcome') throw new Error('the rig port only answers with outcomes');
    return result.outcome;
  };
  const rules = useRules({ state, runScenario, readState: source.readState, watchState: source.watchState });
  const counted = {
    rules: rules.rules,
    start: (): void => {
      starts.current.push({
        workbookKeyWasModel: state.current !== null && rules.rules.workbookKey === state.current.model,
        ruleCount: rules.rules.rules.length,
      });
      rules.start();
    },
    startWith: (options: StartOptions): void => {
      starts.current.push({
        workbookKeyWasModel: state.current !== null && rules.rules.workbookKey === state.current.model,
        ruleCount: rules.rules.rules.length,
        options,
      });
      rules.startWith(options);
    },
  };
  const guided = useGuidedRun({
    workbook: { state, loading: state.phase === 'loading', openSample: source.openSample },
    rules: counted,
    dispatchNav: (event) => {
      navEvents.current.push(event);
      dispatch(event);
    },
    reduced,
    holdMs,
    checkingMinMs,
  });
  snapshot.current = {
    guided,
    rules,
    nav,
    navEvents: navEvents.current,
    starts: starts.current,
    scenarioRuns: port.log.length,
  };
  return (
    <button type="button" onClick={guided.run} disabled={guided.disabled}>
      Run the sample
    </button>
  );
}
