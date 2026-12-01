/**
 * Precise_Text (guided-check-ui, Requirement 11, criteria 8 and 9).
 *
 * The shortest decimal text of the number, grouped in thousands, with no rounding and no padding.
 * "$" is written after the sign when `money` is true. Used where two figures would otherwise read
 * the same, and for Probe_Range numbers, so a step of 0.001 never reads 0.00.
 */
import { groupThousands, roundDecimalString } from './plain';

export function preciseText(n: number, money = false): string {
  if (!Number.isFinite(n)) {
    return String(n);
  }
  // A limit of 1000 decimals only expands an exponent form; it rounds nothing.
  const plain = roundDecimalString(String(Math.abs(n)), 1000);
  const dot = plain.indexOf('.');
  const whole = dot === -1 ? plain : plain.slice(0, dot);
  const fraction = dot === -1 ? '' : plain.slice(dot);
  const sign = n < 0 ? '-' : '';
  return `${sign}${money ? '$' : ''}${groupThousands(whole)}${fraction}`;
}
