// Lossless formula tokenizer (design, "Formula tokenizer and call extraction"). Concatenating
// the `text` of every token gives back the input. It never throws: text it does not recognize
// becomes an `operator` token, and an unclosed string, quoted name or bracket runs to the end.

export type FormulaTokenKind =
  | 'string'
  | 'sheetName'
  | 'bracket'
  | 'error'
  | 'number'
  | 'name'
  | 'operator'
  | 'comma'
  | 'semicolon'
  | 'paren'
  | 'brace'
  | 'whitespace';

export interface FormulaToken {
  kind: FormulaTokenKind;
  text: string;
  start: number; // offset of the first UTF-16 unit in the formula text
  end: number; // offset after the last unit
}

const WHITESPACE = /\s+/y;
const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const NAME = /[\p{L}_\\$][\p{L}\p{M}\p{N}_.\\$?]*/uy;
const ERROR_LITERAL =
  /#(?:N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA)/iy;
const TWO_CHAR_OPERATORS: ReadonlySet<string> = new Set(['<=', '>=', '<>']);

function matchAt(pattern: RegExp, text: string, index: number): string | null {
  pattern.lastIndex = index;
  const m = pattern.exec(text);
  return m === null ? null : m[0];
}

// End offset of a quoted run that starts at `index` (on the opening quote). A doubled quote
// inside is an escaped quote. An unclosed run ends at the end of the text.
function quotedEnd(text: string, index: number, quote: string): number {
  let i = index + 1;
  while (i < text.length) {
    if (text[i] === quote) {
      if (text[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return text.length;
}

// End offset of a bracketed run that starts on `[`. Brackets may nest (`[Table1[Col]]`). Inside,
// an apostrophe escapes the next `[`, `]`, `#` or `'` (`[[Age '[0,18)]]`), so that character is
// not a bracket.
function bracketEnd(text: string, index: number): number {
  let depth = 0;
  for (let i = index; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" && i > index) {
      const next = text[i + 1];
      if (next === '[' || next === ']' || next === '#' || next === "'") i += 1;
    } else if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

export function tokenizeFormula(text: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let i = 0;
  const push = (kind: FormulaTokenKind, end: number): void => {
    tokens.push({ kind, text: text.slice(i, end), start: i, end });
    i = end;
  };
  while (i < text.length) {
    const ch = text[i] as string;
    const ws = matchAt(WHITESPACE, text, i);
    if (ws !== null) {
      push('whitespace', i + ws.length);
    } else if (ch === '"') {
      push('string', quotedEnd(text, i, '"'));
    } else if (ch === "'") {
      push('sheetName', quotedEnd(text, i, "'"));
    } else if (ch === '[') {
      push('bracket', bracketEnd(text, i));
    } else if (ch === '#') {
      const err = matchAt(ERROR_LITERAL, text, i);
      push(err === null ? 'operator' : 'error', i + (err === null ? 1 : err.length));
    } else if (ch === ',') {
      push('comma', i + 1);
    } else if (ch === ';') {
      push('semicolon', i + 1);
    } else if (ch === '(' || ch === ')') {
      push('paren', i + 1);
    } else if (ch === '{' || ch === '}') {
      push('brace', i + 1);
    } else {
      const num = matchAt(NUMBER, text, i);
      if (num !== null) {
        push('number', i + num.length);
        continue;
      }
      const name = matchAt(NAME, text, i);
      if (name !== null) {
        push('name', i + name.length);
        continue;
      }
      if (TWO_CHAR_OPERATORS.has(text.slice(i, i + 2))) {
        push('operator', i + 2);
        continue;
      }
      const cp = text.codePointAt(i) as number;
      push('operator', i + String.fromCodePoint(cp).length);
    }
  }
  return tokens;
}
