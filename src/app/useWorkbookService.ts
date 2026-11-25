import { useCallback, useEffect, useRef, useState } from 'react';
import { WorkbookService } from '../client/WorkbookService';
import { initialWorkbookState } from '../client/workbookState';
import type { WorkbookState } from '../client/workbookState';
import type { SampleId } from '../samples/manifest';

export interface WorkbookServiceBinding {
  state: WorkbookState;
  /** True while an open is in flight. The drop zone and the sample list are disabled then. */
  loading: boolean;
  openFiles: (files: File[]) => void;
  openSample: (id: SampleId) => void;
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

  useEffect(() => {
    const service = createService();
    serviceRef.current = service;
    setState(service.state);
    setLoading(service.loading);
    const unsubscribe = service.subscribe((next) => {
      setState(next);
      setLoading(service.loading);
    });
    return (): void => {
      unsubscribe();
      service.dispose();
      if (serviceRef.current === service) serviceRef.current = null;
    };
  }, [createService]);

  const openFiles = useCallback((files: File[]): void => {
    void serviceRef.current?.open({ kind: 'files', files });
  }, []);
  const openSample = useCallback((id: SampleId): void => {
    void serviceRef.current?.open({ kind: 'sample', id });
  }, []);

  return { state, loading, openFiles, openSample };
}
