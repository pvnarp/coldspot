// The adapter from spec 1's workbook service to the rules check's `ScenarioPort` (task 16.1;
// requirements 8.3, 15.3, 15.4). This is the only file under `src/rules` that imports spec 1's
// client error classes.

import { EngineFailureError } from '../../client/EngineClient';
import { ScenarioRejectedError } from '../../engine/validateRequest';
import type { ScenarioOutcome, ScenarioRequest } from '../../model/results';
import type { PortResult, ScenarioPort } from '../check/context';

/** What the adapter needs from the service (or the client): one scenario run. */
export interface ScenarioRunner {
  runScenario(request: ScenarioRequest): Promise<ScenarioOutcome>;
}

/**
 * A rejection becomes `rejected`, an engine failure becomes `engineFailed`, an outcome becomes
 * `outcome`. Any other error is not one of the three results and passes through unchanged.
 */
export function createEnginePort(runner: ScenarioRunner): ScenarioPort {
  return {
    async run(request: ScenarioRequest): Promise<PortResult> {
      try {
        const outcome = await runner.runScenario(request);
        return { kind: 'outcome', outcome };
      } catch (error) {
        if (error instanceof ScenarioRejectedError) return { kind: 'rejected', rejection: error.rejection };
        if (error instanceof EngineFailureError) return { kind: 'engineFailed' };
        throw error;
      }
    },
  };
}
