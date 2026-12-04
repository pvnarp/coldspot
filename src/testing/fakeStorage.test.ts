// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeStorage } from './fakeStorage';

// PR #91 fix round 1, finding 3. Controls for FakeStorage: a write through a named property of
// either storage (`localStorage.rule = text`, `sessionStorage['k'] = v`, `delete localStorage.k`) is
// recorded, as the method writes are. Limit: jsdom; the fake sees writes through `window` and the
// global names only.

let fake: ReturnType<typeof installFakeStorage> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
});

describe('FakeStorage named-property writes', () => {
  it('records a dot assignment on localStorage', () => {
    fake = installFakeStorage();
    (window.localStorage as unknown as Record<string, string>).rule = 'text';
    expect(fake.writes).toEqual(['storage.set']);
  });

  it('records an index assignment on sessionStorage', () => {
    fake = installFakeStorage();
    const key = 'k';
    (window.sessionStorage as unknown as Record<string, string>)[key] = 'v';
    expect(fake.writes).toEqual(['storage.set']);
  });

  it('records a write through the global names and a delete of a named property', () => {
    fake = installFakeStorage();
    (localStorage as unknown as Record<string, string>).a = '1';
    (sessionStorage as unknown as Record<string, string>).b = '2';
    delete (localStorage as unknown as Record<string, string>).a;
    expect(fake.writes).toEqual(['storage.set', 'storage.set', 'storage.delete']);
  });

  it('keeps recording the method writes, and a read records nothing', () => {
    fake = installFakeStorage();
    window.localStorage.setItem('k', 'v');
    window.sessionStorage.removeItem('k');
    window.localStorage.clear();
    expect(window.localStorage.getItem('k')).toBeNull();
    expect((window.localStorage as unknown as Record<string, string | undefined>).k).toBeUndefined();
    expect(fake.writes).toEqual(['storage.setItem', 'storage.removeItem', 'storage.clear']);
  });

  it('restores the real storages', () => {
    const before = window.localStorage;
    fake = installFakeStorage();
    expect(window.localStorage).not.toBe(before);
    fake.restore();
    fake = null;
    expect(window.localStorage).toBe(before);
    expect(localStorage).toBe(before);
  });
});
