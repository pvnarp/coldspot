// The Guided_Run (spec 3, Requirement 5; design, Data flow, "Run (the Guided_Run)"). The one place a
// Check starts without the "Check rules" button. It opens the Hero_Sample, waits until the rules
// store holds that workbook's rules, and calls `rules.start` once. It never calls `runCheck`.

import { useCallback, useEffect, useRef } from 'react';
import type { WorkbookState } from '../../client/workbookState';
import type { EngineFailure, ImportRejection } from '../../model/rejections';
import type { PartialLoadMessage } from '../../model/summary';
import type { WorkbookModel } from '../../model/workbook';
import { HERO_SAMPLE_ID } from '../../samples/manifest';
import type { SampleId } from '../../samples/manifest';
import type { RulesState } from '../../rules/state/rulesState';
import type { NavEvent } from './navState';

export interface GuidedRunInput {
  workbook: { state: WorkbookState; loading: boolean; openSample: (id: SampleId) => void };
  rules: { rules: RulesState; start: () => void };
  dispatchNav: (event: NavEvent) => void;
}

export interface GuidedRun {
  run: () => void;
  /** True while a load runs or a Check runs (Requirement 5, criterion 3). */
  disabled: boolean;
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
  const disabled = loading || rulesState.check !== null;

  const run = useCallback((): void => {
    const now = latest.current;
    if (now.workbook.loading || now.rules.rules.check !== null) return;
    const s = now.workbook.state;
    pending.current = {
      priorModel: s.current === null ? null : s.current.model,
      rejection: s.rejection,
      partialLoad: s.partialLoad,
      engineFailure: s.engineFailure,
    };
    now.dispatchNav({ type: 'openStarted', kind: 'guided' });
    now.dispatchNav({ type: 'stepChosen', step: 3 });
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
    if (rulesState.check === null) {
      pending.current = null;
      latest.current.rules.start();
    }
  }, [state, rulesState]);

  return { run, disabled };
}
