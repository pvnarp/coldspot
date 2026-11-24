// True only for data that is safe to clone and compare: plain objects, arrays,
// strings, finite numbers, booleans and null. False for undefined (also as a key
// value), classes, Map, Set, functions, symbols, bigint, NaN, infinities, sparse
// arrays, symbol keys and cycles. A final structuredClone rejects a Proxy, which every other check
// here sees as its target. Limit: that clone runs once at the top, so a very large value is copied
// once per call.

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
    // Own names are the indexes plus "length", and nothing else.
    if (Object.getOwnPropertyNames(value).length !== value.length + 1) return false;
    for (let i = 0; i < value.length; i += 1) {
      if (!checkProperty(value, String(i), next)) return false;
    }
    return true;
  }
  if (!isPlainObject(value)) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!checkProperty(value, key, next)) return false;
  }
  return true;
}

// A property passes only when it is an own, enumerable data property whose value is plain. The
// descriptor is read without calling a getter, so an accessor is rejected and never run.
function checkProperty(owner: object, key: string, ancestors: object[]): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  if (descriptor === undefined) return false;
  if (!('value' in descriptor) || descriptor.enumerable !== true) return false;
  return check(descriptor.value, ancestors);
}

export function isPlainData(value: unknown): boolean {
  if (!check(value, [])) return false;
  // A transparent Proxy looks like its target to every check above. structuredClone throws on a
  // Proxy (a DataCloneError), so a value that cannot be cloned is not plain data.
  try {
    structuredClone(value);
  } catch {
    return false;
  }
  return true;
}
