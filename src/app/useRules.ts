import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkbookState } from '../client/workbookState';
import { logFault } from '../log/safeLog';
import type { Finding } from '../model/findings';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import { buildCellIndex } from '../rules/cellIndex';
import type { CheckDeps } from '../rules/check/context';
import { runCheck } from '../rules/check/runCheck';
import { initialRulesState, rulesReducer } from '../rules/state/rulesState';
import type { RulesEvent, RulesState } from '../rules/state/rulesState';
import { defaultCheckConfig } from '../rules/types';
import type { RuleId, RuleSpec } from '../rules/types';
import { clock, yieldToPage } from '../rules/wiring/clock';
import { createEnginePort } from '../rules/wiring/enginePort';

/** What the hook reads from the workbook service binding: its state and its one scenario call. */
export interface RulesSource {
  state: WorkbookState;
  runScenario: (request: ScenarioRequest) => Promise<ScenarioOutcome>;
}

export interface RulesBinding {
  rules: RulesState;
  phase: WorkbookState['phase'];
  findings: readonly Finding[];
  add: (spec: RuleSpec) => void;
  change: (id: RuleId, spec: RuleSpec) => void;
  remove: (id: RuleId) => void;
  /** Starts one Check. Does nothing while a Check runs, with no rules, or with no workbook. */
  start: () => void;
}

const NO_FINDINGS: readonly Finding[] = [];

// Binds the rules reducer to React. The store is a ref plus a state copy, so the Check, which runs
// between renders, reads the newest state at once. A Check starts only from `start`, never on a
// load, an add or a change.
export function useRules(source: RulesSource): RulesBinding {
  const store = useRef<RulesState>(initialRulesState);
  const [rules, setRules] = useState<RulesState>(initialRulesState);
  const latest = useRef<RulesSource>(source);
  const alive = useRef(true);
  const waiters = useRef<(() => void)[]>([]);

  const dispatch = useCallback((event: RulesEvent): void => {
    const next = rulesReducer(store.current, event);
    if (next === store.current) return;
    store.current = next;
    if (alive.current) setRules(next);
  }, []);

  const current = source.state.current;
  const model = current === null ? null : current.model;
  const sampleId = current === null ? undefined : current.sampleId;
  const phase = source.state.phase;
  latest.current = source;

  // The workbook key is the identity of the loaded model. A rejected or partial open keeps it.
  useEffect(() => {
    dispatch(sampleId === undefined ? { type: 'workbookChanged', key: model } : { type: 'workbookChanged', key: model, sampleId });
  }, [model, sampleId, dispatch]);

  useEffect(() => {
    if (phase === 'loading') return;
    for (const resolve of waiters.current.splice(0)) resolve();
  }, [phase]);

  useEffect(() => {
    alive.current = true;
    return (): void => {
      alive.current = false;
      for (const resolve of waiters.current.splice(0)) resolve();
    };
  }, []);

  const start = useCallback((): void => {
    const workbook = latest.current.state.current;
    if (workbook === null || store.current.check !== null) return;
    dispatch({ type: 'checkStarted' });
    const started: RulesState = store.current;
    if (started.check === null || started.workbookKey !== workbook.model) return;
    const checkId = started.check.id;
    const list = started.rules.map((e) => e.rule);
    const deps: CheckDeps = {
      port: createEnginePort({ runScenario: (request) => latest.current.runScenario(request) }),
      index: buildCellIndex(workbook.model),
      config: defaultCheckConfig,
      clock,
      yieldToPage,
      untilNotLoading: () =>
        latest.current.state.phase !== 'loading' || !alive.current
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              waiters.current.push(resolve);
            }),
      isLoading: () => latest.current.state.phase === 'loading',
      isCurrent: (ruleId, revision) =>
        store.current.rules.some((e) => e.rule.id === ruleId && e.rule.revision === revision),
      isCheckCurrent: () =>
        alive.current &&
        store.current.workbookKey === workbook.model &&
        store.current.check !== null &&
        store.current.check.id === checkId,
      report: dispatch,
      checkId,
    };
    runCheck(deps, list).catch(() => {
      logFault({ category: 'rules', code: 'rules_exception' });
      dispatch({ type: 'checkEnded', checkId });
    });
  }, [dispatch]);

  const add = useCallback((spec: RuleSpec): void => dispatch({ type: 'ruleAdded', spec }), [dispatch]);
  const change = useCallback(
    (id: RuleId, spec: RuleSpec): void => dispatch({ type: 'ruleChanged', id, spec }),
    [dispatch],
  );
  const remove = useCallback((id: RuleId): void => dispatch({ type: 'ruleRemoved', id }), [dispatch]);

  const findings = current === null ? NO_FINDINGS : current.findings;
  return useMemo(
    () => ({ rules, phase, findings, add, change, remove, start }),
    [rules, phase, findings, add, change, remove, start],
  );
}
