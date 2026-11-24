import fc from 'fast-check';

// An independent evaluator for a small arithmetic grammar: whole-number literals, references to
// operand cells, unary minus and the four operators. It shares no code with the formula engine, so
// a test that compares the two compares two implementations.

export type Expr =
  | { kind: 'literal'; value: number }
  | { kind: 'operand'; index: number }
  | { kind: 'negate'; inner: Expr }
  | { kind: 'binary'; operator: '+' | '-' | '*' | '/'; left: Expr; right: Expr };

// A number, or 'div0' when a division by zero happened anywhere in the expression.
export type Evaluated = number | 'div0';

export function evaluateExpr(expr: Expr, operands: readonly number[]): Evaluated {
  switch (expr.kind) {
    case 'literal':
      return expr.value;
    case 'operand':
      return operands[expr.index] ?? 0;
    case 'negate': {
      const inner = evaluateExpr(expr.inner, operands);
      return inner === 'div0' ? 'div0' : -inner;
    }
    case 'binary': {
      const left = evaluateExpr(expr.left, operands);
      const right = evaluateExpr(expr.right, operands);
      if (left === 'div0' || right === 'div0') return 'div0';
      if (expr.operator === '+') return left + right;
      if (expr.operator === '-') return left - right;
      if (expr.operator === '*') return left * right;
      return right === 0 ? 'div0' : left / right;
    }
  }
}

// Formula text without the leading `=`. Every operation is parenthesized.
export function renderExpr(expr: Expr, operandAddress: (index: number) => string): string {
  switch (expr.kind) {
    case 'literal':
      return String(expr.value);
    case 'operand':
      return operandAddress(expr.index);
    case 'negate':
      return `(-${renderExpr(expr.inner, operandAddress)})`;
    case 'binary':
      return `(${renderExpr(expr.left, operandAddress)}${expr.operator}${renderExpr(expr.right, operandAddress)})`;
  }
}

export function arbExpr(depth: number, operandCount: number): fc.Arbitrary<Expr> {
  const leaf: fc.Arbitrary<Expr> = fc.oneof(
    fc.integer({ min: 0, max: 9 }).map((value): Expr => ({ kind: 'literal', value })),
    fc.integer({ min: 0, max: operandCount - 1 }).map((index): Expr => ({ kind: 'operand', index })),
  );
  if (depth <= 0) return leaf;
  const sub = arbExpr(depth - 1, operandCount);
  return fc.oneof(
    leaf,
    sub.map((inner): Expr => ({ kind: 'negate', inner })),
    fc
      .tuple(fc.constantFrom('+', '-', '*', '/'), sub, sub)
      .map(([operator, left, right]): Expr => ({ kind: 'binary', operator, left, right })),
  );
}
