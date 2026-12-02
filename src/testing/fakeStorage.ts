import { vi } from 'vitest';

// FakeStorage (spec 3, task 9.5): records every write the page makes to a place that outlives the
// page: `localStorage`, `sessionStorage`, IndexedDB, `document.cookie`, `history.pushState`,
// `history.replaceState` and the location hash. jsdom only.
//
// How each is seen: the Storage prototype methods are spied, so both storages count. Each storage
// is also replaced, on `window` and on the global object when that is another object, by a proxy
// that records a named-property write (`localStorage.rule = text`, `sessionStorage[k] = v`,
// `delete localStorage.k`, `Object.defineProperty`) and keeps it out of the real storage. `indexedDB`
// is replaced on `window` by a stub whose every method records; `document.cookie` gets an own
// accessor that records sets; the two history methods are spied; the hash cannot be spied in
// jsdom (its `location` is not configurable), so a `hashchange` listener records each change and
// `hashAtStart` lets a test compare the hash after.

export interface FakeStorage {
  readonly writes: string[];
  readonly hashAtStart: string;
  restore(): void;
}

const STORAGE_NAMES = ['localStorage', 'sessionStorage'] as const;

// A proxy over a real storage. Reads and method calls pass through (methods bound to the real
// storage, which jsdom requires, so the prototype spies still see them). Named-property writes,
// deletes and defines are recorded and not applied.
function recordingStorage(real: Storage, writes: string[]): Storage {
  return new Proxy(real, {
    get(target, key): unknown {
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
    set(): boolean {
      writes.push('storage.set');
      return true;
    },
    defineProperty(): boolean {
      writes.push('storage.set');
      return true;
    },
    deleteProperty(): boolean {
      writes.push('storage.delete');
      return true;
    },
  });
}

export function installFakeStorage(): FakeStorage {
  const writes: string[] = [];
  const spies = [
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      writes.push('storage.setItem');
    }),
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      writes.push('storage.removeItem');
    }),
    vi.spyOn(Storage.prototype, 'clear').mockImplementation(() => {
      writes.push('storage.clear');
    }),
    vi.spyOn(window.history, 'pushState').mockImplementation(() => {
      writes.push('history.pushState');
    }),
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
      writes.push('history.replaceState');
    }),
  ];

  const hosts: object[] = window === (globalThis as unknown) ? [window] : [window, globalThis];
  const swapped: { host: object; name: string; original: PropertyDescriptor | undefined }[] = [];
  for (const name of STORAGE_NAMES) {
    const real = window[name];
    const fake = recordingStorage(real, writes);
    for (const host of hosts) {
      swapped.push({ host, name, original: Object.getOwnPropertyDescriptor(host, name) });
      Object.defineProperty(host, name, { configurable: true, get: (): Storage => fake });
    }
  }

  const hadIndexedDb = Object.getOwnPropertyDescriptor(window, 'indexedDB');
  const record = (name: string) => (): never => {
    writes.push(`indexedDB.${name}`);
    throw new Error('FakeStorage: IndexedDB is not allowed');
  };
  Object.defineProperty(window, 'indexedDB', {
    configurable: true,
    value: { open: record('open'), deleteDatabase: record('deleteDatabase'), databases: record('databases') },
  });

  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: (): string => '',
    set: (): void => {
      writes.push('document.cookie');
    },
  });

  const onHash = (): void => {
    writes.push('location.hash');
  };
  window.addEventListener('hashchange', onHash);
  const hashAtStart = window.location.hash;

  return {
    writes,
    hashAtStart,
    restore(): void {
      for (const spy of spies) spy.mockRestore();
      for (const { host, name, original } of swapped.reverse()) {
        if (original === undefined) Reflect.deleteProperty(host, name);
        else Object.defineProperty(host, name, original);
      }
      if (hadIndexedDb === undefined) Reflect.deleteProperty(window, 'indexedDB');
      else Object.defineProperty(window, 'indexedDB', hadIndexedDb);
      Reflect.deleteProperty(document, 'cookie');
      window.removeEventListener('hashchange', onHash);
    },
  };
}
