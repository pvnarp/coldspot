import { useCallback, useEffect, useRef, useState } from 'react';
import { WorkbookService } from '../client/WorkbookService';
import { initialWorkbookState } from '../client/workbookState';
import type { WorkbookState } from '../client/workbookState';
import { ScenarioRejectedError } from '../engine/validateRequest';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import type { SampleId } from '../samples/manifest';

export interface WorkbookServiceBinding {
  state: WorkbookState;
  /** True while an open is in flight. The drop zone and the sample list are disabled then. */
  loading: boolean;
  openFiles: (files: File[]) => void;
  openSample: (id: SampleId) => void;
  /** Runs one scenario on the loaded workbook, through the service's one engine client. */
  runScenario: (request: ScenarioRequest) => Promise<ScenarioOutcome>;
  /** The service's state now, which can be newer than `state` until React renders. */
  readState: () => WorkbookState;
  /** Calls the listener on every service notification, before React renders it. */
  watchState: (listener: (state: WorkbookState) => void) => () => void;
}

export function createDefaultService(): WorkbookService {
  return new WorkbookService();
}

// Binds one WorkbookService to React. The service is made in the effect and disposed in its
// cleanup, so StrictMode's second mount in development leaves exactly one live service. The
// service makes its Workers only when an open needs them, so a mount that is undone at once has
// made none. The real Workers are made by the clients of the service (EngineClient and
// ImportClient), one Import_Worker per file.
export function useWorkbookService(createService: () => WorkbookService = createDefaultService): WorkbookServiceBinding {
  const [state, setState] = useState<WorkbookState>(initialWorkbookState);
  const [loading, setLoading] = useState(false);
  const serviceRef = useRef<WorkbookService | null>(null);
  const watchers = useRef(new Set<(state: WorkbookState) => void>());
  const notifyWatchers = (next: WorkbookState): void => {
    for (const listener of [...watchers.current]) listener(next);
  };

  useEffect(() => {
    const service = createService();
    serviceRef.current = service;
    setState(service.state);
    setLoading(service.loading);
    // A Check waiting on the old service's load is woken to recheck its workbook against the new
    // one, which may already be ready (PR #53 review round 2, blocking 1).
    notifyWatchers(service.state);
    const unsubscribe = service.subscribe((next) => {
      setState(next);
      setLoading(service.loading);
      notifyWatchers(next);
    });
    return (): void => {
      unsubscribe();
      service.dispose();
      if (serviceRef.current === service) {
        serviceRef.current = null;
        notifyWatchers(initialWorkbookState);
      }
    };
  }, [createService]);

  const openFiles = useCallback((files: File[]): void => {
    void serviceRef.current?.open({ kind: 'files', files });
  }, []);
  const openSample = useCallback((id: SampleId): void => {
    void serviceRef.current?.open({ kind: 'sample', id });
  }, []);

  // The rules check reaches the one engine client through the service (CR-3). With no service
  // (before the mount effect, or after its cleanup) there is no workbook to run on.
  const runScenario = useCallback((request: ScenarioRequest): Promise<ScenarioOutcome> => {
    const service = serviceRef.current;
    return service === null
      ? Promise.reject(new ScenarioRejectedError({ code: 'no_workbook' }))
      : service.runScenario(request);
  }, []);

  // The live state for a running Check (PR #53 review round 1, blocking 1 and 2). With no service
  // there is no workbook.
  const readState = useCallback((): WorkbookState => serviceRef.current?.state ?? initialWorkbookState, []);
  const watchState = useCallback((listener: (state: WorkbookState) => void): (() => void) => {
    watchers.current.add(listener);
    return (): void => {
      watchers.current.delete(listener);
    };
  }, []);

  return { state, loading, openFiles, openSample, runScenario, readState, watchState };
}
