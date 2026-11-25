import { describeEngineFailure, describeImportRejection } from '../model/rejections';
import type { EngineFailure, ImportRejection } from '../model/rejections';

export interface MessageBannerProps {
  rejection: ImportRejection | null;
  engineFailure: EngineFailure | null;
}

// One message at most. The workbook state never holds both (an engine failure clears a rejection),
// and if a caller passes both, the engine failure wins because it also emptied the screen (13.6).
// The text comes from the model functions of task 5.5 only: nothing is written here.
export function MessageBanner({ rejection, engineFailure }: MessageBannerProps): React.JSX.Element | null {
  if (engineFailure !== null) {
    return (
      <div role="alert" data-testid="message-banner" data-kind="engineFailure">
        {describeEngineFailure(engineFailure)}
      </div>
    );
  }
  if (rejection !== null) {
    return (
      <div role="alert" data-testid="message-banner" data-kind="importRejection">
        {describeImportRejection(rejection)}
      </div>
    );
  }
  return null;
}
