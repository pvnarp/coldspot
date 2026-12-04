// The Guided_Run (spec 3, Requirement 5; design, Data flow, "Run (the Guided_Run)"; spec cold-read-design,
// Requirement 33, J1). The one place a Check starts without the "Check rules" button. It opens the
// Hero_Sample, waits until the rules store holds that workbook's rules, keeps Step 2 with the filled
// rule on screen for `holdMs`, then moves to Step 3 and calls `rules.start` once, asking for the whole
// scenario budget so the count on the Checking screen is real. With Reduced_Motion it starts at once.
// It never calls `runCheck`.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkbookState } from '../../client/workbookState';
import type { EngineFailure, ImportRejection } from '../../model/rejections';
import type { PartialLoadMessage } from '../../model/summary';
import type { WorkbookModel } from '../../model/workbook';
import { HERO_SAMPLE_ID } from '../../samples/manifest';
import type { SampleId } from '../../samples/manifest';
import type { RulesState } from '../../rules/state/rulesState';
import type { NavEvent } from './navState';

/** How long Step 2 stays on screen in the sample run (the mock's timing). */
export const GUIDED_STEP_TWO_MS = 2200;
/** The least time the Checking screen stays up in the sample run. */
export const GUIDED_CHECKING_MIN_MS = 2400;

export interface GuidedStartOptions {
  exhaustBudget?: boolean;
  minDurationMs?: number;
}

export interface GuidedRunInput {
  workbook: { state: WorkbookState; loading: boolean; openSample: (id: SampleId) => void };
  rules: { rules: RulesState; start: () => void; startWith?: (options: GuidedStartOptions) => void };
  dispatchNav: (event: NavEvent) => void;
  /** True under Reduced_Motion: no Step 2 hold, no held-back Checking. Default false. */
  reduced?: boolean;
  /** How long Step 2 shows before the Check. Default `GUIDED_STEP_TWO_MS`. */
  holdMs?: number;
  /** The least time the Checking screen stays up. Default `GUIDED_CHECKING_MIN_MS`. */
  checkingMinMs?: number;
}

export interface GuidedRun {
  run: () => void;
  /** True while a load runs, Step 2 is held or a Check runs (Requirement 5, criterion 3). */
  disabled: boolean;
  /** True while Step 2 shows the filled rule before the Check (J1). */
  filling: boolean;
}

// The state of the workbook source when the run began. A rejection, partial load or engine failure
// that differs from these, and is not null, belongs to this run's open.
interface Pending {
  priorModel: WorkbookModel | null;
  rejection: ImportRejection | null;
  partialLoad: PartialLoadMessage | null;
  engineFailure: EngineFailure | null;
}

export function useGuidedRun(input: GuidedRunInput): GuidedRun {
  const { state, loading } = input.workbook;
  const rulesState = input.rules.rules;
  const pending = useRef<Pending | null>(null);
  const latest = useRef(input);
  latest.current = input;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [filling, setFilling] = useState(false);
  const disabled = loading || rulesState.check !== null || filling;

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const run = useCallback((): void => {
    const now = latest.current;
    if (now.workbook.loading || now.rules.rules.check !== null || timer.current !== null) return;
    const s = now.workbook.state;
    pending.current = {
      priorModel: s.current === null ? null : s.current.model,
      rejection: s.rejection,
      partialLoad: s.partialLoad,
      engineFailure: s.engineFailure,
    };
    now.dispatchNav({ type: 'openStarted', kind: 'guided' });
    if (now.reduced === true) now.dispatchNav({ type: 'stepChosen', step: 3 });
    now.workbook.openSample(HERO_SAMPLE_ID);
  }, []);

  useEffect(() => {
    const p = pending.current;
    if (p === null) return;
    const failed =
      (state.rejection !== null && state.rejection !== p.rejection) ||
      (state.partialLoad !== null && state.partialLoad !== p.partialLoad) ||
      (state.engineFailure !== null && state.engineFailure !== p.engineFailure);
    if (failed) {
      pending.current = null;
      return;
    }
    if (state.phase === 'loading' || state.current === null || state.current.model === p.priorModel) return;
    if (state.current.sampleId !== HERO_SAMPLE_ID) {
      pending.current = null;
      return;
    }
    if (rulesState.workbookKey !== state.current.model) return;
    // The store holds this workbook with no Rules: the run ends here, so a later load starts no Check.
    if (rulesState.rules.length === 0) {
      pending.current = null;
      return;
    }
    if (rulesState.check !== null) return;
    pending.current = null;
    const model = state.current.model;
    const begin = (): void => {
      timer.current = null;
      setFilling(false);
      const now = latest.current;
      // The user left the sample while Step 2 was held: no Check starts.
      if (now.workbook.state.current === null || now.workbook.state.current.model !== model) return;
      // A Check already runs (26.3): the hold starts no second one.
      if (now.rules.rules.check !== null) return;
      now.dispatchNav({ type: 'stepChosen', step: 3 });
      const minMs = now.checkingMinMs ?? GUIDED_CHECKING_MIN_MS;
      const options: GuidedStartOptions =
        now.reduced === true || minMs <= 0 ? { exhaustBudget: true } : { exhaustBudget: true, minDurationMs: minMs };
      if (now.rules.startWith === undefined) now.rules.start();
      else now.rules.startWith(options);
    };
    const hold = latest.current.holdMs ?? GUIDED_STEP_TWO_MS;
    if (latest.current.reduced === true || hold <= 0) {
      begin();
      return;
    }
    setFilling(true);
    timer.current = setTimeout(begin, hold);
  }, [state, rulesState]);

  return { run, disabled, filling };
}
