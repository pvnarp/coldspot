// The Step_Track data of the guided page (spec 3, design "The Step_Track"). Pure.

import type { WorkbookState } from '../../client/workbookState';
import type { RulesState } from '../../rules/state/rulesState';
import type { NavState } from './navState';
import { screenFor } from './navState';
import type { Screen } from './screenTypes';

export type StepNumber = 1 | 2 | 3;

export interface StepInfo {
  step: StepNumber;
  label: '1 Open a sheet' | '2 Say what should hold' | '3 See what breaks';
  available: boolean;
  current: boolean;
  done: boolean;
}

/** The Step each Screen belongs to. Loading and the File_Problem belong to Step 1. */
export function stepOfScreen(screen: Screen): StepNumber {
  switch (screen) {
    case 'landing':
    case 'loading':
    case 'file_problem':
      return 1;
    case 'say':
    case 'fix':
      return 2;
    case 'checking':
    case 'overview':
    case 'findings':
    case 'detail':
    case 'all_clear':
      return 3;
  }
}

function hasFormulaCell(work: WorkbookState): boolean {
  if (work.current === null) return false;
  return work.current.summary.sheets.some((sheet) => sheet.formulaCellCount > 0);
}

export function stepsFor(work: WorkbookState, rules: RulesState, nav: NavState): [StepInfo, StepInfo, StepInfo] {
  const formulas = hasFormulaCell(work);
  const running = rules.check !== null;
  const anyResult = rules.rules.some((entry) => entry.result !== null);
  const currentStep = stepOfScreen(screenFor(work, rules, nav));
  return [
    { step: 1, label: '1 Open a sheet', available: true, current: currentStep === 1, done: formulas },
    {
      step: 2,
      label: '2 Say what should hold',
      available: formulas,
      current: currentStep === 2,
      done: rules.rules.length > 0 && (running || anyResult),
    },
    { step: 3, label: '3 See what breaks', available: running || anyResult, current: currentStep === 3, done: false },
  ];
}
