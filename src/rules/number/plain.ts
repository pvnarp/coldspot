/**
 * Plain_Number: how the rules check writes a number when no supported
 * number format applies (design, "Number display").
 *
 * Limit: rounding works on the shortest decimal text that JavaScript gives
 * for the double, not on its exact binary value.
 */

const EXPONENT_FORM = /^(\d+)(?:\.(\d+))?e([+-]?\d+)$/i;

/** Expand an exponent form such as `1e-7` or `1.5e+21` by moving the point in the text. */
function expandExponent(text: string): string {
  const match = EXPONENT_FORM.exec(text);
  if (match === null) {
    return text;
  }
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  const exponent = Number(match[3]);
  const digits = whole + fraction;
  const point = whole.length + exponent;
  if (point <= 0) {
    return `0.${'0'.repeat(-point)}${digits}`;
  }
  if (point >= digits.length) {
    return digits + '0'.repeat(point - digits.length);
  }
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

/** Add one unit to the last digit of a digit string, with carry. */
function incrementDigits(digits: string): string {
  const out = digits.split('');
  let i = out.length - 1;
  while (i >= 0) {
    if (out[i] === '9') {
      out[i] = '0';
      i -= 1;
    } else {
      out[i] = String(Number(out[i]) + 1);
      return out.join('');
    }
  }
  return `1${out.join('')}`;
}

/**
 * Round the magnitude text of a non-negative decimal number to at most
 * `decimals` decimals, half away from zero, working on the text only.
 * Accepts plain digits (`12.3456`) or an exponent form (`1.5e-7`).
 * Text with fewer decimals than `decimals` is returned unchanged (no padding).
 */
export function roundDecimalString(text: string, decimals: number): string {
  const plain = expandExponent(text);
  const dot = plain.indexOf('.');
  const whole = dot === -1 ? plain : plain.slice(0, dot);
  const fraction = dot === -1 ? '' : plain.slice(dot + 1);
  if (fraction.length <= decimals) {
    return plain;
  }
  let kept = fraction.slice(0, decimals);
  let integer = whole;
  if (fraction.charCodeAt(decimals) >= 53) {
    // The next digit is 5 or more: add one unit at the last kept place.
    const bumped = incrementDigits(whole + kept);
    integer = bumped.slice(0, bumped.length - decimals);
    kept = bumped.slice(bumped.length - decimals);
  }
  return decimals > 0 ? `${integer}.${kept}` : integer;
}

/** Group the digits of a whole-number string in thousands with commas. */
export function groupThousands(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** True when the text holds no digit from 1 to 9. */
export function isAllZeros(text: string): boolean {
  return !/[1-9]/.test(text);
}

/** Write a number as a Plain_Number (Requirement 2, criteria 9 to 11). */
export function formatPlainNumber(n: number): string {
  if (!Number.isFinite(n)) {
    return String(n);
  }
  const rounded = roundDecimalString(String(Math.abs(n)), 6);
  const dot = rounded.indexOf('.');
  const whole = dot === -1 ? rounded : rounded.slice(0, dot);
  let fraction = dot === -1 ? '' : rounded.slice(dot + 1);
  fraction = fraction.padEnd(2, '0');
  while (fraction.length > 2 && fraction.endsWith('0')) {
    fraction = fraction.slice(0, -1);
  }
  const body = `${groupThousands(whole)}.${fraction}`;
  return n < 0 && !isAllZeros(body) ? `-${body}` : body;
}
