import { parseCellAddress } from '../model/address';
import type { Finding } from '../model/findings';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import { describePartialLoad, summarize } from '../model/summary';
import type { LoadOutcome } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import { analyze as analyzeWorkbook, orderFindings } from './analyze';
import type { AnalysisResult } from './analyze';
import { loadWorkbook } from './loadWorkbook';
import type { EngineBuilder, LoadedWorkbook } from './loadWorkbook';
import { planLoad } from './planLoad';
import { runScenario } from './scenario';
import { validateRequest } from './validateRequest';

// What the facade can be given in place of its defaults. Tests pass a builder or an analysis that
// observes or breaks the step; production code passes nothing.
export interface FormulaEngineParts {
  build?: EngineBuilder;
  analyze?: (loaded: LoadedWorkbook, model: WorkbookModel) => AnalysisResult;
}

interface ActiveWorkbook {
  loaded: LoadedWorkbook;
  analysis: AnalysisResult;
  // Lower-cased sheet name to canonical address to the model's formula text (4.5).
  formulas: Map<string, Map<string, string>>;
}

function formulaTexts(model: WorkbookModel): Map<string, Map<string, string>> {
  const sheets = new Map<string, Map<string, string>>();
  for (const sheet of model.sheets) {
    const cells = new Map<string, string>();
    for (const cell of sheet.cells) {
      if (cell.kind === 'formula') cells.set(cell.address, cell.formula);
    }
    sheets.set(sheet.name.toLowerCase(), cells);
  }
  return sheets;
}

// The facade of the formula engine (design, "Engine facade"): load, run and the model's formula
// text. It holds one active workbook at a time.
// A cheap read of the old instance after its destroy threw: the id of its first sheet.
function stillAnswers(active: ActiveWorkbook): boolean {
  try {
    const first = active.loaded.sheetKeys.values().next();
    return first.done === true || active.loaded.engine.sheetId(first.value) !== undefined;
  } catch {
    return false;
  }
}

export class FormulaEngine {
  private active: ActiveWorkbook | undefined;
  private readonly parts: FormulaEngineParts;

  constructor(parts: FormulaEngineParts = {}) {
    this.parts = parts;
  }

  // Loads a workbook (design, `load` steps 1, 6 and 7). `notices` are the out-of-scope Findings
  // that the importer produced for this model. They are placed by the Finding order of the design
  // (kind, then tab order), so they follow the engine Findings, a notice with no sheet comes
  // first, and sheet notices follow the tabs. A sheet that cannot load gives
  // `partial` and builds nothing, so the active workbook stays as it was. Any throw destroys the
  // candidate, leaves the active workbook alone and propagates to the host.
  load(model: WorkbookModel, notices: readonly Finding[] = []): LoadOutcome {
    const plan = planLoad(model);
    if (plan.failed.length > 0) {
      return { status: 'partial', partialLoad: describePartialLoad(model.fileName, plan.failed) };
    }

    const loaded = loadWorkbook(model, this.parts.build);
    // Everything that can throw runs before the swap: the analysis, the result, then the destroy
    // of the old instance (step 7). A throw destroys the candidate and leaves the active workbook
    // as it was (PR #30 review round 1, should fix 1).
    let next: ActiveWorkbook;
    let outcome: LoadOutcome;
    let destroyingOld = false;
    try {
      const analysis = (this.parts.analyze ?? analyzeWorkbook)(loaded, model);
      next = { loaded, analysis, formulas: formulaTexts(model) };
      outcome = {
        status: 'loaded',
        summary: summarize(model),
        findings: orderFindings(model, [analysis.findings, notices]),
      };
      destroyingOld = true;
      this.active?.loaded.engine.destroy();
    } catch (error) {
      // The failure is what the host reports (step 7), so a destroy that also throws does not
      // replace it (PR #31 review round 3, should fix 2).
      try {
        loaded.engine.destroy();
      } catch {
        // Ignored: the original failure is rethrown below.
      }
      // A destroy of the old instance that threw may have released it first. The old workbook is
      // kept only while its engine still answers; otherwise there is no workbook, and a run is the
      // no_workbook rejection rather than a call into a destroyed engine (PR #32 review round 1,
      // should fix 4).
      if (destroyingOld && this.active !== undefined && !stillAnswers(this.active)) this.active = undefined;
      throw error;
    }
    this.active = next;
    return outcome;
  }

  // Runs one scenario. With no workbook it throws the `no_workbook` rejection (8.5). A rejection
  // or an engine fault of `runScenario` propagates as it is: a fault is never turned into a
  // rejection or an outcome (7.9).
  run(request: ScenarioRequest): ScenarioOutcome {
    const active = this.active;
    // `runScenario` validates the request against the workbook, so the facade validates only when
    // there is none (one validation per run, PR #30 review round 1, should fix 2).
    if (active === undefined) {
      validateRequest(request, undefined);
      throw new Error('unreachable: validateRequest rejects without a workbook');
    }
    return runScenario(active.loaded, active.analysis.marks, request);
  }

  // The formula text of the model, never the engine's rewritten text (4.5). Undefined for a cell
  // that is not a formula cell of the model, an unknown sheet, an invalid address or no workbook.
  formulaTextOf(sheet: string, address: string): string | undefined {
    const parsed = parseCellAddress(address);
    if (!parsed.ok || typeof sheet !== 'string') return undefined;
    return this.active?.formulas.get(sheet.toLowerCase())?.get(parsed.canonical);
  }
}
