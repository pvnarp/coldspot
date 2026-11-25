import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import * as importer from '../import/importWorkbook';
import { buildZip } from '../testing/packageBuilder';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import type { PackagePart } from '../testing/packageBuilder';
import { DISABLED_NETWORK_APIS, installLockdown } from './lockdown';
import { attachImportHost, handleImportRequest } from './importHost';
import type { ImportPort } from './importHost';
import type { ImportResponse } from './protocol';

vi.mock('../import/importWorkbook', async (loadActual) => {
  const actual = await loadActual<typeof import('../import/importWorkbook')>();
  return { importWorkbook: vi.fn(actual.importWorkbook) };
});

// SheetJS read with a hook a test can set. With no hook it calls the real read.
const sheetjs = vi.hoisted(() => ({ read: undefined as (() => never) | undefined }));

vi.mock('xlsx', async (loadActual) => {
  const actual = (await loadActual()) as Record<string, unknown>;
  return {
    ...actual,
    read: (...args: unknown[]): unknown =>
      sheetjs.read !== undefined ? sheetjs.read() : (actual['read'] as (...a: unknown[]) => unknown)(...args),
  };
});

const MARKER = 'MARKER-library-text-7781';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

function rels(target: string, kind: string): string {
  return `<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL_NS}/${kind}" Target="${target}"/></Relationships>`;
}

function parts(sheet: string): PackagePart[] {
  return [
    { name: '[Content_Types].xml', text: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>' },
    { name: '_rels/.rels', text: rels('xl/workbook.xml', 'officeDocument') },
    { name: 'xl/workbook.xml', text: `<workbook xmlns="${NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', text: rels('worksheets/sheet1.xml', 'worksheet') },
    { name: 'xl/worksheets/sheet1.xml', text: sheet },
  ];
}

const WITH_CELLS = `<worksheet xmlns="${NS}"><sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>A1*2</f></c></row></sheetData></worksheet>`;

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

function fakePort(): { port: ImportPort; sent: ImportResponse[] } {
  const sent: ImportResponse[] = [];
  const port: ImportPort = {
    onmessage: null,
    postMessage: (message): void => {
      sent.push(message);
    },
  };
  return { port, sent };
}

const mocked = vi.mocked(importer.importWorkbook);

afterEach(() => {
  vi.restoreAllMocks();
  sheetjs.read = undefined;
});

describe('importHost', () => {
  it('answers imported for a valid file, with the id of the request', () => {
    const bytes = toBuffer(buildZip(parts(WITH_CELLS)));
    const response = handleImportRequest({ id: 7, type: 'import', bytes, fileName: 'book.xlsx' });
    expect(response.type).toBe('imported');
    expect(response.id).toBe(7);
    if (response.type !== 'imported') throw new Error('expected imported');
    expect(response.model.fileName).toBe('book.xlsx');
    expect(response.model.sheets.map((sheet) => sheet.name)).toEqual(['Data']);
    expect(response.notices).toEqual([]);
  });

  it('answers import_rejected for a bad file', () => {
    const bytes = toBuffer(new TextEncoder().encode('just text'));
    expect(handleImportRequest({ id: 3, type: 'import', bytes, fileName: 'a.xlsx' })).toEqual({
      id: 3,
      type: 'import_rejected',
      rejection: { code: 'not_workbook' },
    });
  });

  it('answers a fault with no library text when the importer throws', () => {
    mocked.mockImplementationOnce(() => {
      throw new Error(`parse failed at ${MARKER}`);
    });
    const response = handleImportRequest({ id: 4, type: 'import', bytes: new ArrayBuffer(1), fileName: 'a.xlsx' });
    expect(response).toEqual({ id: 4, type: 'fault', fault: { category: 'import', code: 'load_exception' } });
    expect(JSON.stringify(response)).not.toContain(MARKER);
  });

  it('maps a thrown non-Error value to load_exception without reading it', () => {
    mocked.mockImplementationOnce(() => {
      throw { message: MARKER };
    });
    const response = handleImportRequest({ id: 5, type: 'import', bytes: new ArrayBuffer(1), fileName: 'a.xlsx' });
    expect(response).toEqual({ id: 5, type: 'fault', fault: { category: 'import', code: 'load_exception' } });
  });

  it.each(DISABLED_NETWORK_APIS)('maps a call to %s at startup scope to network_disabled', (api) => {
    const scope: Record<string, unknown> = {};
    installLockdown(scope);
    mocked.mockImplementationOnce(() => {
      (scope[api] as (...args: unknown[]) => unknown)(MARKER);
      throw new Error('unreachable');
    });
    const response = handleImportRequest({ id: 9, type: 'import', bytes: new ArrayBuffer(1), fileName: 'a.xlsx' });
    expect(response).toEqual({ id: 9, type: 'fault', fault: { category: 'import', code: 'network_disabled' } });
    expect(JSON.stringify(response)).not.toContain(MARKER);
  });

  it('answers through the port, and a malformed message gets an unexpected_message fault', () => {
    const { port, sent } = fakePort();
    attachImportHost(port);
    const bytes = toBuffer(buildZip(parts(WITH_CELLS)));
    port.onmessage?.({ data: { id: 1, type: 'import', bytes, fileName: 'book.xlsx' } });
    port.onmessage?.({ data: { id: 2, type: 'other' } });
    port.onmessage?.({ data: 'text' });
    expect(sent.map((message) => message.type)).toEqual(['imported', 'fault', 'fault']);
    expect(sent[1]).toEqual({ id: 2, type: 'fault', fault: { category: 'protocol', code: 'unexpected_message' } });
    expect(sent[2]).toEqual({ id: 0, type: 'fault', fault: { category: 'protocol', code: 'unexpected_message' } });
  });

  it('writes nothing to the console', () => {
    const spies: MockInstance[] = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    mocked.mockImplementationOnce(() => {
      throw new Error(MARKER);
    });
    handleImportRequest({ id: 1, type: 'import', bytes: new ArrayBuffer(1), fileName: 'a.xlsx' });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('PR #27 review round 1, blocking: task 13.11 fault replies through the port', () => {
  it('a library error carrying marker text posts exactly one load_exception fault with the request id and no marker', () => {
    const { port, sent } = fakePort();
    attachImportHost(port);
    mocked.mockImplementationOnce(() => {
      throw new Error(`parse failed at ${MARKER}`);
    });
    port.onmessage?.({ data: { id: 21, type: 'import', bytes: new ArrayBuffer(1), fileName: 'a.xlsx' } });
    expect(sent).toStrictEqual([{ id: 21, type: 'fault', fault: { category: 'import', code: 'load_exception' } }]);
    expect(JSON.stringify(sent)).not.toContain(MARKER);
  });

  it.each(DISABLED_NETWORK_APIS)('a call to %s during an import posts exactly one network_disabled fault', (api) => {
    const { port, sent } = fakePort();
    attachImportHost(port);
    const scope: Record<string, unknown> = {};
    installLockdown(scope);
    mocked.mockImplementationOnce(() => {
      (scope[api] as (...args: unknown[]) => unknown)(MARKER);
      throw new Error('unreachable');
    });
    port.onmessage?.({ data: { id: 22, type: 'import', bytes: new ArrayBuffer(1), fileName: 'a.xlsx' } });
    expect(sent).toStrictEqual([{ id: 22, type: 'fault', fault: { category: 'import', code: 'network_disabled' } }]);
    expect(JSON.stringify(sent)).not.toContain(MARKER);
  });
});

describe('PR #26 review round 1: importHost', () => {
  it('blocking 7: a disabled network call inside SheetJS read maps to network_disabled through the real importer', () => {
    const scope: Record<string, unknown> = {};
    installLockdown(scope);
    sheetjs.read = (): never => {
      (scope['fetch'] as (...args: unknown[]) => unknown)(MARKER);
      throw new Error('unreachable');
    };
    const bytes = toBuffer(buildZip(parts(WITH_CELLS)));
    const response = handleImportRequest({ id: 11, type: 'import', bytes, fileName: 'book.xlsx' });
    expect(response).toEqual({ id: 11, type: 'fault', fault: { category: 'import', code: 'network_disabled' } });
    expect(JSON.stringify(response)).not.toContain(MARKER);
  });

  it('blocking 7: any other exception inside SheetJS read is an unreadable rejection, not a fault', () => {
    sheetjs.read = (): never => {
      throw new Error(MARKER);
    };
    const bytes = toBuffer(buildZip(parts(WITH_CELLS)));
    const response = handleImportRequest({ id: 12, type: 'import', bytes, fileName: 'book.xlsx' });
    expect(response).toEqual({ id: 12, type: 'import_rejected', rejection: { code: 'unreadable' } });
  });

  it('should fix 14: a request whose id is not finite gets the protocol fault with id 0', () => {
    const { port, sent } = fakePort();
    attachImportHost(port);
    const bytes = toBuffer(buildZip(parts(WITH_CELLS)));
    for (const id of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      port.onmessage?.({ data: { id, type: 'import', bytes, fileName: 'book.xlsx' } });
    }
    expect(sent).toEqual(
      [0, 1, 2].map(() => ({ id: 0, type: 'fault', fault: { category: 'protocol', code: 'unexpected_message' } })),
    );
  });
});
