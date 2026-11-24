// True only for data that is safe to clone and compare: plain objects, arrays,
// strings, finite numbers, booleans and null. False for undefined (also as a key
// value), classes, Map, Set, functions, symbols, bigint, NaN, infinities, sparse
// arrays, symbol keys and cycles.

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function check(value: unknown, ancestors: object[]): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return true;
    case 'number':
      return Number.isFinite(value);
    case 'object':
      break;
    default:
      return false;
  }
  if (ancestors.includes(value)) return false;
  const next = [...ancestors, value];
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false;
    if (Object.getOwnPropertySymbols(value).length > 0) return false;
    for (let i = 0; i < value.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(value, i)) return false;
      if (!check((value as unknown[])[i], next)) return false;
    }
    return Object.keys(value).length === value.length;
  }
  if (!isPlainObject(value)) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  for (const key of Object.keys(value)) {
    if (!check((value as Record<string, unknown>)[key], next)) return false;
  }
  return true;
}

export function isPlainData(value: unknown): boolean {
  return check(value, []);
}
