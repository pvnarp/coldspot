import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildZip } from '../testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../testing/xlsxParts';
import { NetworkDisabledError } from '../worker/lockdown';
import { importWorkbook } from './importWorkbook';

// PR #26 review round 1, blocking 7. The real importWorkbook runs; only SheetJS read, CFB.read and
// toModel are given a hook that a test can make throw. With no hook set they call the real code.

type Fn = (...args: unknown[]) => unknown;

const hooks = vi.hoisted(() => ({
  read: undefined as (() => never) | undefined,
  cfbRead: undefined as (() => never) | undefined,
  toModel: undefined as (() => never) | undefined,
}));

vi.mock('xlsx', async (loadActual) => {
  const actual = (await loadActual()) as Record<string, unknown>;
  const cfb = actual['CFB'] as Record<string, unknown>;
  return {
    ...actual,
    read: (...args: unknown[]): unknown => (hooks.read !== undefined ? hooks.read() : (actual['read'] as Fn)(...args)),
    CFB: {
      ...cfb,
      read: (...args: unknown[]): unknown =>
        hooks.cfbRead !== undefined ? hooks.cfbRead() : (cfb['read'] as Fn)(...args),
    },
  };
});

vi.mock('./toModel', async (loadActual) => {
  const actual = await loadActual<typeof import('./toModel')>();
  return {
    ...actual,
    toModel: (...args: Parameters<typeof actual.toModel>): ReturnType<typeof actual.toModel> =>
      hooks.toModel !== undefined ? hooks.toModel() : actual.toModel(...args),
  };
});

const MARKER = 'MARKER-cell-text-4417';

function disabled(): never {
  throw new NetworkDisabledError('fetch');
}

function plainFailure(): never {
  throw new Error(`library text ${MARKER}`);
}

const BOOK = buildZip(
  xlsxParts([{ name: 'Data', xml: worksheetXml('<row r="1"><c r="A1"><v>1</v></c></row>') }], {
    extra: [{ name: 'xl/vbaProject.bin', text: 'x' }],
  }),
);

afterEach(() => {
  hooks.read = undefined;
  hooks.cfbRead = undefined;
  hooks.toModel = undefined;
});

describe('PR #26 review round 1, blocking 7: a NetworkDisabledError leaves importWorkbook', () => {
  it('control: with no hook the book imports', () => {
    expect(importWorkbook(BOOK, 'book.xlsx').ok).toBe(true);
  });

  it('is rethrown from inside readWorkbook (SheetJS read)', () => {
    hooks.read = disabled;
    expect(() => importWorkbook(BOOK, 'book.xlsx')).toThrow(NetworkDisabledError);
  });

  it('is rethrown from inside readContainerEntries (CFB.read)', () => {
    hooks.cfbRead = disabled;
    expect(() => importWorkbook(BOOK, 'book.xlsx')).toThrow(NetworkDisabledError);
  });

  it('is rethrown from inside importWorkbook itself (toModel)', () => {
    hooks.toModel = disabled;
    expect(() => importWorkbook(BOOK, 'book.xlsx')).toThrow(NetworkDisabledError);
  });

  it('is rethrown for an OLE signature too (CFB.read in the signature step)', () => {
    hooks.cfbRead = disabled;
    const ole = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(() => importWorkbook(ole, 'book.xlsx')).toThrow(NetworkDisabledError);
  });

  it('any other exception from those places is still unreadable, with no library text', () => {
    for (const hook of ['read', 'cfbRead', 'toModel'] as const) {
      hooks[hook] = plainFailure;
      const outcome = importWorkbook(BOOK, 'book.xlsx');
      expect(outcome).toEqual({ ok: false, rejection: { code: 'unreadable' } });
      expect(JSON.stringify(outcome)).not.toContain(MARKER);
      hooks[hook] = undefined;
    }
  });
});
