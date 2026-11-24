import { describe, expect, it } from 'vitest';
import { buildOle, buildZip, WORKBOOK_PARTS } from '../testing/packageBuilder';
import { readContainerEntries, readWorkbook, writeContainer } from './sheetjsAdapter';

const encoder = new TextEncoder();

describe('sheetjsAdapter', () => {
  it('lists zip entries without the Root Entry prefix or the pseudo entry, and reads their text', () => {
    const entries = readContainerEntries(
      buildZip([...WORKBOOK_PARTS, { name: 'xl/externalLinks/_rels/externalLink1.xml.rels', text: 'target' }]),
    );
    expect([...(entries?.names ?? [])].sort()).toEqual([
      '[Content_Types].xml',
      'xl/externalLinks/_rels/externalLink1.xml.rels',
      'xl/workbook.xml',
    ]);
    expect(entries?.readText('xl/workbook.xml')).toBe('<workbook/>');
    expect(entries?.readText('xl/missing.xml')).toBeUndefined();
  });

  it('lists the streams of an OLE container', () => {
    const entries = readContainerEntries(buildOle(['EncryptionInfo', 'EncryptedPackage']));
    expect([...(entries?.names ?? [])].sort()).toEqual(['EncryptedPackage', 'EncryptionInfo']);
  });

  it('returns undefined for bytes that are not a container', () => {
    expect(readContainerEntries(encoder.encode('plain text'))).toBeUndefined();
  });

  it('reports a password-protected container with its own code', () => {
    // SheetJS reads the version in the first four bytes of EncryptionInfo before it reports the password.
    const encrypted = writeContainer(
      [
        { path: '/EncryptionInfo', bytes: Uint8Array.from([4, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0]) },
        { path: '/EncryptedPackage', bytes: Uint8Array.from([1, 2, 3, 4]) },
      ],
      'cfb',
    );
    expect(readWorkbook(encrypted)).toEqual({ ok: false, code: 'password_protected' });
  });

  it('reports an OLE container with no valid encryption header as unreadable, with no library text', () => {
    expect(readWorkbook(buildOle(['EncryptionInfo', 'EncryptedPackage']))).toEqual({ ok: false, code: 'unreadable' });
  });

  it('reports a truncated zip as unreadable', () => {
    const zip = writeContainer([{ path: 'a.txt', bytes: encoder.encode('x'.repeat(200)) }], 'zip');
    expect(readWorkbook(zip.slice(0, Math.floor(zip.length / 2)))).toEqual({ ok: false, code: 'unreadable' });
  });
});
