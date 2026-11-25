import { findFunctionCalls, normalizeFunctionName } from '../formula/calls';
import { VOLATILE_FUNCTIONS } from '../formula/ownReasons';
import { tokenizeFormula } from '../formula/tokenize';
import type { FormulaToken } from '../formula/tokenize';
import type { EngineResult, EngineValue } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import type { ArgValue } from '../lookup/classify';
import { rethrowFault } from './faults';

// Origin-aware argument evaluation, shared by the mark analysis (task 16.1) and the lookup
// warning analysis (task 16.3), so the mark and the warning read the same value (design, "Lookup
// analysis"). `calculateFormula` evaluates at A1 (hyperformulaFacts.test.ts), so each
// argument-less ROW() and COLUMN() is first replaced by the row and column number of the formula
// cell the call is in, written as a plain number. ROW(A5) with an argument is left alone. Other
// position-dependent forms stay unhandled (owner decision 2026-11-24, "Lookup mode at the formula
// cell").

export interface ArgOrigin {
  /** Model sheet name of the formula cell. */
  sheet: string;
  /** 1-based row number of the formula cell. */
  row: number;
  /** 1-based column number of the formula cell. */
  column: number;
}

function nextSignificant(tokens: readonly FormulaToken[], from: number): number {
  let i = from;
  while (i < tokens.length && tokens[i]?.kind === 'whitespace') i += 1;
  return i;
}

// Replaces each call to ROW or COLUMN that has no argument with the origin's number. A call with
// an argument (`ROW(A5)`, `COLUMN(B:B)`) is not touched. Names inside strings, quoted sheet names
// and brackets are not tokens of kind `name`, so they are never replaced.
export function substituteOrigin(expression: string, row: number, column: number): string {
  const tokens = tokenizeFormula(expression);
  let out = '';
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i] as FormulaToken;
    if (token.kind === 'name') {
      const name = normalizeFunctionName(token.text);
      const open = tokens[i + 1];
      if ((name === 'ROW' || name === 'COLUMN') && open?.kind === 'paren' && open.text === '(') {
        const closeAt = nextSignificant(tokens, i + 2);
        const close = tokens[closeAt];
        if (close?.kind === 'paren' && close.text === ')') {
          out += String(name === 'ROW' ? row : column);
          i = closeAt + 1;
          continue;
        }
      }
    }
    out += token.text;
    i += 1;
  }
  return out;
}

function toArgValue(value: EngineValue | undefined): ArgValue {
  if (value === undefined || value === null) return { type: 'empty' };
  if (typeof value === 'number') return { type: 'number', value };
  if (typeof value === 'boolean') return { type: 'boolean', value };
  if (typeof value === 'string') return { type: 'text', value };
  return { type: 'error' };
}

// A scalar is the value. A matrix of one cell reads as that cell. A matrix of more than one cell
// is an error value, as the engine gives #VALUE! for it as a lookup mode (PR #29 review round 1,
// owner decision 2026-11-25, "Rectangular lookup modes").
function toArg(result: EngineResult): ArgValue {
  if (typeof result === 'object' && result !== null && 'matrix' in result) {
    const cells = result.matrix.reduce((count, row) => count + row.length, 0);
    if (cells > 1) return { type: 'error' };
    return toArgValue(result.matrix[0]?.[0]);
  }
  return toArgValue(result);
}

export type ArgEvaluator = (expression: string, origin: ArgOrigin) => ArgValue;

// Values that stand for an evaluation that threw, as opposed to an error value that the engine
// returned (11.12). A thrown evaluation is not cached, so the identity is the one the caller got.
// The evaluator makes a fresh object for each throw.
const thrownValues = new WeakSet<object>();

// True when an expression holds a call to a function of 9.9 (the set the volatile mark uses).
function hasVolatileCall(expression: string): boolean {
  return findFunctionCalls(tokenizeFormula(expression)).some((call) => VOLATILE_FUNCTIONS.has(call.name));
}

// True when the value came from an evaluation that threw. A caller that must skip the call in that
// case (task 16.3) asks here; the mark analysis still reads it as an error value.
export function evaluationThrew(value: ArgValue): boolean {
  return thrownValues.has(value);
}

// The evaluator keeps one cache per loaded workbook, keyed by the sheet and the substituted
// expression text, so copied formulas whose substituted text differs never share a value. The
// cache holds the evaluated value only; a verdict built on it needs its own key (task 16.3).
// A throw while evaluating gives the error value (marked by `evaluationThrew`) and is not cached.
// An EngineFaultError and a NetworkDisabledError are not caught and reach the worker host.
export function createArgEvaluator(loaded: LoadedWorkbook): ArgEvaluator {
  const cache = new Map<string, ArgValue>();
  return (expression, origin) => {
    const substituted = substituteOrigin(expression, origin.row, origin.column);
    // A volatile argument is not sampled: one draw would be shared by every copy of the formula,
    // and the cells already carry the volatile mark (owner decision 2026-11-25, "Volatile lookup
    // arguments"). It reads as an error value, which gives no empty-text mark and no order check.
    if (hasVolatileCall(substituted)) return { type: 'error' };
    const key = `${origin.sheet}\u0000${substituted}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let value: ArgValue;
    try {
      const sheetId = loaded.engine.sheetId(origin.sheet);
      value =
        sheetId === undefined
          ? { type: 'error' }
          : toArg(loaded.engine.calculateFormula('=' + substituted, sheetId));
    } catch (error) {
      rethrowFault(error);
      // A throw is not cached: it belongs to this call, and a later call with the same text reads
      // the engine again (PR #29 review round 3, should fix).
      const threw: ArgValue = { type: 'error' };
      thrownValues.add(threw);
      return threw;
    }
    cache.set(key, value);
    return value;
  };
}
