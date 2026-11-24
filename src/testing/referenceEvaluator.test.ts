import { describe, expect, it } from 'vitest';
import { evaluateExpr, renderExpr } from './referenceEvaluator';
import type { Expr } from './referenceEvaluator';

const lit = (value: number): Expr => ({ kind: 'literal', value });
const op = (index: number): Expr => ({ kind: 'operand', index });
const bin = (operator: '+' | '-' | '*' | '/', left: Expr, right: Expr): Expr => ({
  kind: 'binary',
  operator,
  left,
  right,
});

describe('referenceEvaluator', () => {
  it('evaluates each operator, negation and operands', () => {
    expect(evaluateExpr(bin('+', lit(2), op(0)), [5])).toBe(7);
    expect(evaluateExpr(bin('-', lit(2), op(0)), [5])).toBe(-3);
    expect(evaluateExpr(bin('*', lit(3), op(1)), [0, -4])).toBe(-12);
    expect(evaluateExpr(bin('/', lit(1), lit(4)), [])).toBe(0.25);
    expect(evaluateExpr({ kind: 'negate', inner: lit(6) }, [])).toBe(-6);
  });

  it('reports div0 for a zero divisor and carries it outward', () => {
    expect(evaluateExpr(bin('/', lit(1), op(0)), [0])).toBe('div0');
    expect(evaluateExpr(bin('+', lit(1), bin('/', lit(1), lit(0))), [])).toBe('div0');
    expect(evaluateExpr({ kind: 'negate', inner: bin('/', lit(0), lit(0)) }, [])).toBe('div0');
  });

  it('renders every operation in parentheses', () => {
    const expr = bin('*', { kind: 'negate', inner: op(1) }, bin('-', lit(2), op(0)));
    expect(renderExpr(expr, (i) => `AF${String(31 + i)}`)).toBe('((-AF32)*(2-AF31))');
  });
});
