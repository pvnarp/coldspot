import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScenarioRequest } from '../model/results';
import type { WorkbookModel } from '../model/workbook';
import { arbValidRequest } from '../testing/arbRequest';
import type { RequestWorld } from '../testing/arbRequest';
import { arbWorkbookModel } from '../testing/arbWorkbook';
import { analyze } from './analyze';
import { loadWorkbook } from './loadWorkbook';
import { planLoad } from './planLoad';
import { runScenario } from './scenario';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. It uses the workbooks of `arbWorkbookModel` and the requests of `arbValidRequest`, so
// it does not cover lookup, volatile or dynamic-array formulas beyond what those generators make.
// The reference is the run itself: the same request is run twice on one loaded workbook and the
// two `results` lists are compared with `toEqual` (`runDurationMs` is a clock reading and is left
// out on purpose, 7.3 names `results`).

function worldOf(model: WorkbookModel): RequestWorld {
  return {
    sheetNames: model.sheets.map((sheet) => sheet.name),
    cells: model.sheets.flatMap((sheet) =>
      sheet.cells.map((cell) => ({ sheet: sheet.name, address: cell.address, kind: cell.kind })),
    ),
  };
}

const arbCase: fc.Arbitrary<{ model: WorkbookModel; request: ScenarioRequest; other: ScenarioRequest }> =
  arbWorkbookModel.chain((model) =>
    fc
      .tuple(arbValidRequest(worldOf(model)), arbValidRequest(worldOf(model)))
      .map(([request, other]) => ({ model, request, other })),
  );

describe('scenario idempotence', () => {
  // Feature: workbook-import-formula-runner, Property 11: Runs are idempotent
  it('returns equal results when the same valid request is run twice in a row', () => {
    let compared = 0;
    let withInputs = 0;
    let withOutputs = 0;
    let interleaved = 0;
    let inputsChangedResults = 0;

    fc.assert(
      fc.property(arbCase, ({ model, request, other }) => {
        if (planLoad(model).failed.length > 0) return;
        const loaded = loadWorkbook(model);
        try {
          const marks = analyze(loaded, model).marks;

          const first = runScenario(loaded, marks, request);
          const second = runScenario(loaded, marks, request);
          expect(second.results).toEqual(first.results);
          expect(second.results).toHaveLength(request.outputs.length);

          // The same request after a different request ran in between gives the same results.
          runScenario(loaded, marks, other);
          const third = runScenario(loaded, marks, request);
          expect(third.results).toEqual(first.results);

          compared += 1;
          if (request.inputs.length > 0) withInputs += 1;
          if (request.outputs.length > 0) withOutputs += 1;
          if (other.inputs.length > 0) interleaved += 1;
          // Control: the inputs matter, so equality is not just "nothing happens".
          const bare = runScenario(loaded, marks, { ...request, inputs: [] });
          if (JSON.stringify(bare.results) !== JSON.stringify(first.results)) inputsChangedResults += 1;
        } finally {
          loaded.engine.destroy();
        }
      }),
      { numRuns: 200 },
    );

    // The generator reaches every case the property claims.
    expect(compared).toBeGreaterThanOrEqual(100);
    expect(withInputs).toBeGreaterThan(0);
    expect(withOutputs).toBeGreaterThan(0);
    expect(interleaved).toBeGreaterThan(0);
    expect(inputsChangedResults).toBeGreaterThan(0);
  }, 300_000);
});
