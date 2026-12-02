import { vi } from 'vitest';

// FakeStorage (spec 3, task 9.5): records every write the page makes to a place that outlives the
// page: `localStorage`, `sessionStorage`, IndexedDB, `document.cookie`, `history.pushState`,
// `history.replaceState` and the location hash. jsdom only.
//
// How each is seen: the Storage prototype methods are spied, so both storages count; `indexedDB`
// is replaced on `window` by a stub whose every method records; `document.cookie` gets an own
// accessor that records sets; the two history methods are spied; the hash cannot be spied in
// jsdom (its `location` is not configurable), so a `hashchange` listener records each change and
// `hashAtStart` lets a test compare the hash after.

export interface FakeStorage {
  readonly writes: string[];
  readonly hashAtStart: string;
  restore(): void;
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
      if (hadIndexedDb === undefined) Reflect.deleteProperty(window, 'indexedDB');
      else Object.defineProperty(window, 'indexedDB', hadIndexedDb);
      Reflect.deleteProperty(document, 'cookie');
      window.removeEventListener('hashchange', onHash);
    },
  };
}
