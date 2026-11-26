import type { WorkbookService } from '../client/WorkbookService';
import { DropZone } from './DropZone';
import { FindingsPanel } from './FindingsPanel';
import { MessageBanner } from './MessageBanner';
import { RulesPanel } from './RulesPanel';
import { SampleList } from './SampleList';
import { useRules } from './useRules';
import { createDefaultService, useWorkbookService } from './useWorkbookService';
import { WorkbookSummary } from './WorkbookSummary';

export interface AppProps {
  /** Makes the service. A test gives one with fake workers. */
  createService?: () => WorkbookService;
}

// Lays out the parts and passes the service state to them. No spreadsheet logic lives here: the
// parsing and the evaluation run in the workers, so the page stays responsive during a load.
export function App({ createService = createDefaultService }: AppProps): React.JSX.Element {
  const { state, loading, openFiles, openSample, runScenario, readState, watchState } = useWorkbookService(createService);
  const rules = useRules({ state, runScenario, readState, watchState });
  return (
    <main>
      <h1>Coldspot</h1>
      <DropZone onOpen={openFiles} disabled={loading} />
      <SampleList onOpenSample={openSample} disabled={loading} />
      <MessageBanner rejection={state.rejection} engineFailure={state.engineFailure} />
      {state.current === null ? null : <WorkbookSummary summary={state.current.summary} />}
      <FindingsPanel findings={state.current === null ? null : state.current.findings} partialLoad={state.partialLoad} />
      <RulesPanel rules={rules} model={state.current === null ? null : state.current.model} />
    </main>
  );
}
