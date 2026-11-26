// Fixtures for the browser tests: a marker workbook and a request recorder.
//
// Everything here is invented test material. The marker strings are unique per call, so a test can
// search a request's URL, headers and body for them and show that workbook data did not leave.

import type { BrowserContext, Page, Request } from '@playwright/test';
import { buildZip } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';
import type { ScenarioRequest } from '../src/model/results';
import type { WorkbookModel } from '../src/model/workbook';
import { APP_PORT, EXTERNAL_PORT } from './server';

export const APP_ORIGIN = `http://127.0.0.1:${APP_PORT}`;
export const EXTERNAL_ORIGIN = `http://127.0.0.1:${EXTERNAL_PORT}`;

export interface MarkerWorkbook {
  /** The common prefix of every marker. */
  readonly marker: string;
  /** Every marker string, one per field. */
  readonly markers: readonly string[];
  readonly fileName: string;
  readonly sheetName: string;
  readonly definedName: string;
  readonly textValue: string;
  readonly literal: string;
  /** A real .xlsx package. */
  readonly bytes: Uint8Array;
  /** The model the importer should produce for it, for loading straight into an engine. */
  readonly model: WorkbookModel;
  /** Sets A1 to `a1Value` and reads the formulas of A3 and A4. */
  scenario: (a1Value: number) => ScenarioRequest;
}

// A workbook with a unique marker in the file name, the sheet name, a defined name, a text value
// and a formula string literal. The tag must be letters and digits only, so every marker is also a
// valid sheet name, defined name and file name.
export function markerWorkbook(tag: string): MarkerWorkbook {
  if (!/^[A-Za-z0-9]{4,}$/.test(tag)) throw new Error('A marker tag is four or more letters and digits.');
  const marker = `Mk${tag}`;
  const fileName = `${marker}_F.xlsx`;
  const sheetName = `${marker}_S`;
  const definedName = `${marker}_N`;
  const textValue = `${marker}_T`;
  const literal = `${marker}_L`;
  // A1 is a number, A2 is marked text, A3 uses the defined name, A4 holds a marked string literal.
  const rows =
    `<row r="1"><c r="A1"><v>5</v></c></row>` +
    `<row r="2"><c r="A2" t="inlineStr"><is><t>${textValue}</t></is></c></row>` +
    `<row r="3"><c r="A3"><f>${definedName}*2</f></c></row>` +
    `<row r="4"><c r="A4"><f>"${literal}"&amp;A1</f></c></row>`;
  const names = `<definedNames><definedName name="${definedName}">${sheetName}!$A$1</definedName></definedNames>`;
  const bytes = buildZip(xlsxParts([{ name: sheetName, xml: worksheetXml(rows) }], { workbookExtra: names }));
  const model: WorkbookModel = {
    fileName,
    date1904: false,
    sheets: [
      {
        name: sheetName,
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } },
          { address: 'A2', kind: 'constant', value: { type: 'text', value: textValue } },
          { address: 'A3', kind: 'formula', formula: `${definedName}*2` },
          { address: 'A4', kind: 'formula', formula: `"${literal}"&A1` },
        ],
      },
    ],
    names: [{ name: definedName, scope: null, reference: `${sheetName}!$A$1` }],
    externalLinks: [],
  };
  return {
    marker,
    markers: [marker, fileName, sheetName, definedName, textValue, literal],
    fileName,
    sheetName,
    definedName,
    textValue,
    literal,
    bytes,
    model,
    scenario: (a1Value: number): ScenarioRequest => ({
      inputs: [{ sheet: sheetName, address: 'A1', value: a1Value }],
      outputs: [
        { sheet: sheetName, address: 'A3' },
        { sheet: sheetName, address: 'A4' },
      ],
    }),
  };
}

export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  /** Every header, from `allHeaders()` once it settled (so Cookie is included), else the provisional set. */
  readonly headers: Record<string, string>;
  /** True when `headers` came from `allHeaders()`. A test that searches headers should require it. */
  readonly headersComplete: boolean;
  readonly postData: string | null;
  readonly resourceType: string;
  /** Which listeners reported it: the page, the browser context, or both. */
  readonly seenOn: readonly ('page' | 'context')[];
  /** True when Playwright says a service worker made it. A dedicated worker request is not one. */
  readonly fromServiceWorker: boolean;
}

export interface RequestRecorder {
  /** The requests so far, each once, in the order first seen. */
  all: () => RecordedRequest[];
  /**
   * The requests whose URL, header names, header values or body contain the text. Header names are
   * compared without case, because the browser may send them in lower case.
   */
  withText: (text: string) => RecordedRequest[];
  /**
   * Waits until every request seen so far has its full headers. Call it before `withText` or
   * before reading `headers`, because `request.headers()` alone leaves out Cookie.
   */
  settle: () => Promise<void>;
  clear: () => void;
}

// How long `settle` waits for one request's full headers before it leaves `headersComplete` false.
const FULL_HEADERS_TIMEOUT_MS = 5000;

// Records every request made by the page and by the workers it starts. It listens on the page and
// on the browser context and reports each request once, with the listeners that saw it, because
// which one reports a dedicated worker's requests was not confirmed when the design was written.
export function recordRequests(page: Page, context: BrowserContext = page.context()): RequestRecorder {
  const seen = new Map<Request, Set<'page' | 'context'>>();
  const order: Request[] = [];
  const fullHeaders = new Map<Request, Record<string, string>>();
  const pending = new Set<Promise<void>>();
  const capture = (request: Request): void => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((done) => {
      timer = setTimeout(() => {
        done(undefined);
      }, FULL_HEADERS_TIMEOUT_MS);
    });
    const job: Promise<void> = Promise.race([request.allHeaders(), timeout])
      .then(
        (headers) => {
          if (headers !== undefined && seen.has(request)) fullHeaders.set(request, headers);
        },
        () => undefined,
      )
      .finally(() => {
        clearTimeout(timer);
        pending.delete(job);
      });
    pending.add(job);
  };
  const note = (request: Request, source: 'page' | 'context'): void => {
    let sources = seen.get(request);
    if (sources === undefined) {
      sources = new Set();
      seen.set(request, sources);
      order.push(request);
      capture(request);
    }
    sources.add(source);
  };
  page.on('request', (request) => {
    note(request, 'page');
  });
  context.on('request', (request) => {
    note(request, 'context');
  });
  const describe = (request: Request): RecordedRequest => {
    const full = fullHeaders.get(request);
    return {
      url: request.url(),
      method: request.method(),
      headers: full ?? request.headers(),
      headersComplete: full !== undefined,
      postData: request.postData(),
      resourceType: request.resourceType(),
      seenOn: [...(seen.get(request) ?? [])],
      fromServiceWorker: request.serviceWorker() !== null,
    };
  };
  return {
    all: (): RecordedRequest[] => order.map(describe),
    withText: (text: string): RecordedRequest[] =>
      order
        .map(describe)
        .filter(
          (entry) =>
            entry.url.includes(text) ||
            (entry.postData ?? '').includes(text) ||
            Object.entries(entry.headers).some(
              ([name, value]) => name.toLowerCase().includes(text.toLowerCase()) || value.includes(text),
            ),
        ),
    settle: async (): Promise<void> => {
      // A request seen while waiting adds its own job, so loop until none is left.
      while (pending.size > 0) await Promise.all([...pending]);
    },
    clear: (): void => {
      order.length = 0;
      seen.clear();
      fullHeaders.clear();
    },
  };
}
