/**
 * Money_Number (guided-check-ui, Requirement 11, criteria 2, 5 and 13).
 *
 * "$" after the sign, the magnitude rounded half away from zero to two decimals on the shortest
 * decimal text of the double, grouped in thousands, exactly two decimals, and a hyphen-minus first
 * only when the rounded magnitude is not zero. Display only, no float arithmetic.
 *
 * Limit: rounding works on the shortest decimal text JavaScript gives for the double, not on its
 * exact binary value, as `plain.ts` does.
 */
import { groupThousands, isAllZeros, roundDecimalString } from './plain';

export function moneyNumber(n: number): string {
  if (!Number.isFinite(n)) {
    return String(n);
  }
  const rounded = roundDecimalString(String(Math.abs(n)), 2);
  const dot = rounded.indexOf('.');
  const whole = dot === -1 ? rounded : rounded.slice(0, dot);
  const fraction = (dot === -1 ? '' : rounded.slice(dot + 1)).padEnd(2, '0');
  const body = `${groupThousands(whole)}.${fraction}`;
  return n < 0 && !isAllZeros(body) ? `-$${body}` : `$${body}`;
}
