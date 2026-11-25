import { parseCellAddress } from '../model/address';
import type { Finding } from '../model/findings';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import { describePartialLoad, summarize } from '../model/summary';
import type { LoadOutcome } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import { analyze as analyzeWorkbook } from './analyze';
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
export class FormulaEngine {
  private active: ActiveWorkbook | undefined;
  private readonly parts: FormulaEngineParts;

  constructor(parts: FormulaEngineParts = {}) {
    this.parts = parts;
  }

  // Loads a workbook (design, `load` steps 1, 6 and 7). `notices` are the out-of-scope Findings
  // that the importer produced for this model, kept after the engine Findings in the order given
  // (they sort last, as the kind order of `analyze` puts them). A sheet that cannot load gives
  // `partial` and builds nothing, so the active workbook stays as it was. Any throw destroys the
  // candidate, leaves the active workbook alone and propagates to the host.
  load(model: WorkbookModel, notices: readonly Finding[] = []): LoadOutcome {
    const plan = planLoad(model);
    if (plan.failed.length > 0) {
      return { status: 'partial', partialLoad: describePartialLoad(model.fileName, plan.failed) };
    }

    const loaded = loadWorkbook(model, this.parts.build);
    let analysis: AnalysisResult;
    try {
      analysis = (this.parts.analyze ?? analyzeWorkbook)(loaded, model);
    } catch (error) {
      loaded.engine.destroy();
      throw error;
    }

    // The candidate is complete. Swap it in, then destroy the old instance.
    const old = this.active;
    this.active = { loaded, analysis, formulas: formulaTexts(model) };
    old?.loaded.engine.destroy();
    return {
      status: 'loaded',
      summary: summarize(model),
      findings: [...analysis.findings, ...notices],
    };
  }

  // Runs one scenario. With no workbook it throws the `no_workbook` rejection (8.5). A rejection
  // or an engine fault of `runScenario` propagates as it is: a fault is never turned into a
  // rejection or an outcome (7.9).
  run(request: ScenarioRequest): ScenarioOutcome {
    const active = this.active;
    validateRequest(request, active?.loaded);
    if (active === undefined) throw new Error('unreachable: validateRequest rejects without a workbook');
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
