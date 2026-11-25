/**
 * Supported number formats and the display of values (design, "Supported
 * number formats"; Requirement 2, criteria 12, 14 and 18).
 *
 * Limit: this makes no claim that the output matches any spreadsheet program.
 * Rounding works on the shortest decimal text of the double.
 */
import type { Observed } from '../types';
import { formatPlainNumber, groupThousands, isAllZeros, roundDecimalString } from './plain';

/** A format code the rules check can apply. */
export interface NumberFormat {
  readonly prefix: string;
  readonly suffix: string;
  readonly grouped: boolean;
  readonly decimals: number;
  readonly percent: boolean;
}

const LITERAL = '"[^";]*"';
const FORMAT_PATTERN = new RegExp(
  `^(\\$|${LITERAL})?(#,##0|0)(?:\\.(0{1,6}))?(%|${LITERAL})?$`,
);

function unquote(part: string): string {
  return part.startsWith('"') ? part.slice(1, -1) : part;
}

/**
 * Read a format code. Returns `undefined` for no format (`General` in any
 * letter case, an empty code, a missing code) and for any code that is not
 * supported, so the caller writes a Plain_Number.
 */
export function parseNumberFormat(code: string | undefined): NumberFormat | undefined {
  if (code === undefined || code === '' || code.toLowerCase() === 'general') {
    return undefined;
  }
  const match = FORMAT_PATTERN.exec(code);
  if (match === null) {
    return undefined;
  }
  const decimalZeros = match[3] ?? '';
  const suffixPart = match[4] ?? '';
  return {
    prefix: unquote(match[1] ?? ''),
    suffix: unquote(suffixPart),
    grouped: match[2] === '#,##0',
    decimals: decimalZeros.length,
    percent: suffixPart === '%',
  };
}

/** Move the decimal point of plain digit text two places to the right. */
function shiftTwoPlaces(plain: string): string {
  const dot = plain.indexOf('.');
  const whole = dot === -1 ? plain : plain.slice(0, dot);
  const fraction = (dot === -1 ? '' : plain.slice(dot + 1)).padEnd(2, '0');
  const moved = whole + fraction.slice(0, 2);
  const rest = fraction.slice(2);
  const integer = moved.replace(/^0+(?=\d)/, '');
  return rest === '' ? integer : `${integer}.${rest}`;
}

function applyFormat(n: number, format: NumberFormat): string {
  // A limit of 1000 decimals only expands an exponent form; it rounds nothing.
  let magnitude = roundDecimalString(String(Math.abs(n)), 1000);
  if (format.percent) {
    magnitude = shiftTwoPlaces(magnitude);
  }
  const rounded = roundDecimalString(magnitude, format.decimals);
  const dot = rounded.indexOf('.');
  const whole = dot === -1 ? rounded : rounded.slice(0, dot);
  const fraction = (dot === -1 ? '' : rounded.slice(dot + 1)).padEnd(format.decimals, '0');
  const integer = format.grouped ? groupThousands(whole) : whole;
  const digits = format.decimals > 0 ? `${integer}.${fraction}` : integer;
  const sign = n < 0 && !isAllZeros(digits) ? '-' : '';
  const suffix = format.percent ? '%' : format.suffix;
  return `${sign}${format.prefix}${digits}${suffix}`;
}

/**
 * Write a number for display. A supported format code is applied, anything
 * else gives a Plain_Number. Display only: comparisons use the full number.
 */
export function displayNumber(n: number, formatCode: string | undefined): string {
  const format = parseNumberFormat(formatCode);
  if (format === undefined || !Number.isFinite(n)) {
    return formatPlainNumber(n);
  }
  return applyFormat(n, format);
}

/**
 * Write an observed value (Requirement 2, criterion 12): text as it is, a
 * boolean as TRUE or FALSE, empty as "empty", an error as its code. Only a
 * number takes the format.
 */
export function displayValue(observed: Observed, formatCode: string | undefined): string {
  switch (observed.kind) {
    case 'number':
      return displayNumber(observed.value, formatCode);
    case 'text':
      return observed.value;
    case 'boolean':
      return observed.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return 'empty';
    case 'error':
      return String(observed.code);
  }
}
