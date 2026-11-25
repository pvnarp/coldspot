import { ALWAYS_UNSUPPORTED } from './formula/ownReasons';

// Plain, serializable engine settings (design, "load steps", step 4). Other options keep the
// library defaults.
export interface EngineConfig {
  licenseKey: 'gpl-v3';
  maxRows: 1048576;
  maxColumns: 16384;
  // Plain data for the library's address mapping policy. The adapter builds the policy object.
  // The default mapping ran out of memory on a lone cell at XFD1048576 (design, step 4).
  addressMapping: { policy: 'threshold'; threshold: 0.8 };
  nullDate?: { year: 1904; month: 1; day: 1 };
}

export function buildEngineConfig(date1904: boolean): EngineConfig {
  const base: EngineConfig = {
    licenseKey: 'gpl-v3',
    maxRows: 1048576,
    maxColumns: 16384,
    addressMapping: { policy: 'threshold', threshold: 0.8 },
  };
  return date1904 ? { ...base, nullDate: { year: 1904, month: 1, day: 1 } } : base;
}

// The supported names are the registered names minus ALWAYS_UNSUPPORTED (design, Decision 5).
// Names compare upper-cased.
export function supportedFunctionNames(registered: readonly string[]): ReadonlySet<string> {
  const blocked = new Set(ALWAYS_UNSUPPORTED.map((name) => name.toUpperCase()));
  const result = new Set<string>();
  for (const name of registered) {
    const upper = name.toUpperCase();
    if (!blocked.has(upper)) result.add(upper);
  }
  return result;
}
