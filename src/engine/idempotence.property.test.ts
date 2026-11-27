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
import { runFixedSample } from '../testing/fixedSample';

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

type CaseOf = { model: WorkbookModel; request: ScenarioRequest; other: ScenarioRequest };

interface Flags {
  compared: boolean;
  withInputs: boolean;
  withOutputs: boolean;
  interleaved: boolean;
  inputsChangedResults: boolean;
}

const NO_FLAGS: Flags = {
  compared: false,
  withInputs: false,
  withOutputs: false,
  interleaved: false,
  inputsChangedResults: false,
};

// Runs every check of the property on one case and reports which shapes the case covered.
function checkCase({ model, request, other }: CaseOf): Flags {
  if (planLoad(model).failed.length > 0) return NO_FLAGS;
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

    // Control: the inputs matter, so equality is not just "nothing happens".
    const bare = runScenario(loaded, marks, { ...request, inputs: [] });
    return {
      compared: true,
      withInputs: request.inputs.length > 0,
      withOutputs: request.outputs.length > 0,
      interleaved: other.inputs.length > 0,
      inputsChangedResults: JSON.stringify(bare.results) !== JSON.stringify(first.results),
    };
  } finally {
    loaded.engine.destroy();
  }
}

// Coverage floors are counted over a fixed-seed sample of the same generator, so they do not
// depend on the run's seed (task 18.3). They run through fast-check, so a failure there is shrunk
// (PR #31 review round 1, should fix 3). The random cases below still run every check.
const FLOOR_RUNS = 200;

describe('scenario idempotence', () => {
  // Feature: workbook-import-formula-runner, Property 11: Runs are idempotent
  it('Feature: workbook-import-formula-runner, Property 11: Runs are idempotent', () => {
    fc.assert(
      fc.property(arbCase, (c) => {
        checkCase(c);
      }),
      { numRuns: 200 },
    );

    // The fixed-seed sample reaches every case the property claims.
    const flags: Flags[] = [];
    runFixedSample(arbCase, FLOOR_RUNS, (c) => {
      flags.push(checkCase(c));
    });
    const count = (pick: (f: Flags) => boolean): number => flags.filter(pick).length;
    expect(count((f) => f.compared)).toBeGreaterThanOrEqual(100);
    expect(count((f) => f.withInputs)).toBeGreaterThan(0);
    expect(count((f) => f.withOutputs)).toBeGreaterThan(0);
    expect(count((f) => f.interleaved)).toBeGreaterThan(0);
    expect(count((f) => f.inputsChangedResults)).toBeGreaterThan(0);
  }, 300_000);
});
