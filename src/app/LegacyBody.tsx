// TEMPORARY bridge (spec 3, task 6.4). It holds the spec 1 and spec 2 page body as it was before the
// guided frame, for every Screen that a later task builds, so each behaviour stays reachable. Each
// later Screen task removes its Screen from the bridge, and task 17.1 deletes this file.
// Task 7.1: a rejection that keeps the loaded workbook shows its File_Problem here (embedded, the
// Drop_Zone below is the picker) instead of the old message banner, and the Macros_Warning shows here
// until the Say_Screen and the Overview exist.

import type { WorkbookState } from '../client/workbookState';
import type { SampleId } from '../samples/manifest';
import { DropZone } from './DropZone';
import { FindingsPanel } from './FindingsPanel';
import type { Problem } from './guided/screenTypes';
import { MacrosWarning } from './parts/MacrosWarning';
import { RulesPanel } from './RulesPanel';
import { FileProblem } from './screens/FileProblem';
import { busyTextFor } from './screens/Landing';
import { SampleList } from './SampleList';
import type { RulesBinding } from './useRules';
import { WorkbookSummary } from './WorkbookSummary';

export interface LegacyBodyProps {
  state: WorkbookState;
  loading: boolean;
  /** The kind of open in flight, for the busy text; null when none. */
  busy: 'file' | 'sample' | null;
  /** The File_Problem of a rejection or an Engine_Failure, or null. */
  problem: Problem | null;
  /** The spec 1 macros notice of the loaded workbook, or null. */
  macros: string | null;
  rules: RulesBinding;
  onOpenFiles(files: File[]): void;
  onOpenSample(id: SampleId): void;
}

export function LegacyBody({
  state,
  loading,
  busy,
  problem,
  macros,
  rules,
  onOpenFiles,
  onOpenSample,
}: LegacyBodyProps): React.JSX.Element {
  return (
    <div className="legacy-body">
      <h1>Coldspot</h1>
      <DropZone onOpen={onOpenFiles} disabled={loading} busyText={busyTextFor(busy)} />
      <SampleList onOpenSample={onOpenSample} disabled={loading} />
      {problem === null ? null : <FileProblem problem={problem} onChoose={() => undefined} embedded />}
      {macros === null ? null : <MacrosWarning text={macros} />}
      {state.current === null ? null : <WorkbookSummary summary={state.current.summary} />}
      <FindingsPanel findings={state.current === null ? null : state.current.findings} partialLoad={state.partialLoad} />
      <RulesPanel rules={rules} model={state.current === null ? null : state.current.model} />
    </div>
  );
}
