import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { IMPORT_TIMEOUT_MS } from '../import/constraints';
import type { WorkbookModel } from '../model/workbook';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { attachImportHost } from '../worker/importHost';
import type { ImportPort } from '../worker/importHost';
import type { ImportResponse } from '../worker/protocol';
import type { WorkerHandlers, WorkerLike } from './channel';
import { ImportClient } from './ImportClient';

const MARKER = 'MARKER-import-client-4417';

const MODEL: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [] }],
  names: [],
  externalLinks: [],
};

type Script =
  | { kind: 'answer'; afterMs: number; build?: (id: number) => unknown }
  | { kind: 'silent' }
  | { kind: 'throw' }
  | { kind: 'error' }
  | { kind: 'messageerror' };

// A fake Import_Worker. Answers come from a timer, so a fake clock decides when they arrive.
class FakeImportWorker implements WorkerLike {
  handlers: WorkerHandlers | undefined;
  terminateCalls = 0;
  readonly received: unknown[] = [];
  readonly transfers: (Transferable[] | undefined)[] = [];
  // Whether the handlers were ever removed (replaced by ones that do nothing).
  connects = 0;
  private readonly script: Script;

  constructor(script: Script) {
    this.script = script;
  }

  connect(handlers: WorkerHandlers): void {
    this.connects += 1;
    this.handlers = handlers;
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.received.push(message);
    this.transfers.push(transfer);
    const script = this.script;
    const id = (message as { id: number }).id;
    if (script.kind === 'throw') throw new Error(MARKER);
    if (script.kind === 'answer') {
      const answer = script.build ? script.build(id) : { id, type: 'imported', model: MODEL, notices: [] };
      setTimeout(() => {
        this.handlers?.message(answer);
      }, script.afterMs);
    } else if (script.kind === 'error') {
      setTimeout(() => {
        this.handlers?.error();
      }, 5);
    } else if (script.kind === 'messageerror') {
      setTimeout(() => {
        this.handlers?.messageerror();
      }, 5);
    }
  }

  terminate(): void {
    this.terminateCalls += 1;
  }

  // The listeners that were last connected, whatever they are.
  deliver(data: unknown): void {
    this.handlers?.message(data);
  }
}

interface Rig {
  client: ImportClient;
  workers: FakeImportWorker[];
}

function rig(script: Script): Rig {
  const workers: FakeImportWorker[] = [];
  const client = new ImportClient({
    createWorker: (): WorkerLike => {
      const worker = new FakeImportWorker(script);
      workers.push(worker);
      return worker;
    },
  });
  return { client, workers };
}

const bytes = (): ArrayBuffer => new ArrayBuffer(8);

let consoleSpies: MockInstance[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  consoleSpies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  vi.useRealTimers();
});

describe('ImportClient: answers', () => {
  it('posts { id: 1, type, bytes, fileName } with the bytes as a transfer, and returns the model', async () => {
    const { client, workers } = rig({ kind: 'answer', afterMs: 10 });
    const buffer = bytes();
    const pending = client.importBytes(buffer, 'book.xlsx');
    await vi.advanceTimersByTimeAsync(10);
    expect(await pending).toEqual({ ok: true, model: MODEL, notices: [] });
    expect(workers).toHaveLength(1);
    expect(workers[0]?.received).toEqual([{ id: 1, type: 'import', bytes: buffer, fileName: 'book.xlsx' }]);
    expect(workers[0]?.transfers[0]).toEqual([buffer]);
  });

  it('the request counter starts at 1 and one worker is made per file', async () => {
    const { client, workers } = rig({ kind: 'answer', afterMs: 1 });
    const first = client.importBytes(bytes(), 'a.xlsx');
    await vi.advanceTimersByTimeAsync(1);
    await first;
    const second = client.importBytes(bytes(), 'b.xlsx');
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(workers).toHaveLength(2);
    expect((workers[0]?.received[0] as { id: number }).id).toBe(1);
    expect((workers[1]?.received[0] as { id: number }).id).toBe(2);
    expect(workers[0]?.terminateCalls).toBe(1);
    expect(workers[1]?.terminateCalls).toBe(1);
  });

  it('passes a worker rejection through unchanged and does not time out afterwards', async () => {
    const { client, workers } = rig({
      kind: 'answer',
      afterMs: 3,
      build: (id) => ({ id, type: 'import_rejected', rejection: { code: 'password_protected' } }),
    });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(3);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'password_protected' } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  it('an answer of an unknown type is unreadable', async () => {
    const { client } = rig({ kind: 'answer', afterMs: 1, build: (id) => ({ id, type: 'ran' }) });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'unreadable' } });
  });

  it('drops an answer with an unknown id and keeps waiting for the real one', async () => {
    const { client, workers } = rig({ kind: 'silent' });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    workers[0]?.deliver({ id: 77, type: 'imported', model: MODEL, notices: [] });
    workers[0]?.deliver({ id: 77, type: 'fault', fault: { category: 'import', code: 'load_exception' } });
    await vi.advanceTimersByTimeAsync(IMPORT_TIMEOUT_MS);
    expect(workers[0]?.terminateCalls).toBe(0);
    workers[0]?.deliver({ id: 1, type: 'imported', model: MODEL, notices: [] });
    expect(await pending).toEqual({ ok: true, model: MODEL, notices: [] });
  });
});

describe('ImportClient: the 30 000 ms limit (3.10)', () => {
  it('an answer at 29 999 ms succeeds', async () => {
    const { client } = rig({ kind: 'answer', afterMs: 29_999 });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(29_999);
    expect(await pending).toEqual({ ok: true, model: MODEL, notices: [] });
  });

  it('an answer at 30 000 ms succeeds', async () => {
    const { client, workers } = rig({ kind: 'answer', afterMs: 30_000 });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toEqual({ ok: true, model: MODEL, notices: [] });
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  it('an answer at 30 001 ms is import_timeout, and the worker is terminated', async () => {
    const { client, workers } = rig({ kind: 'answer', afterMs: 30_001 });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } });
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  it('a silent worker is not cut off at 30 000 ms and is at 30 001 ms', async () => {
    const { client, workers } = rig({ kind: 'silent' });
    const watched = vi.fn();
    const pending = client.importBytes(bytes(), 'book.xlsx').then(watched);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(watched).not.toHaveBeenCalled();
    expect(workers[0]?.terminateCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(watched).toHaveBeenCalledWith({ ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } });
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  it('a late answer after the timeout is ignored and the listeners are removed', async () => {
    const { client, workers } = rig({ kind: 'silent' });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'import_timeout', limitMs: 30000 } });
    workers[0]?.deliver({ id: 1, type: 'imported', model: MODEL, notices: [] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(workers[0]?.terminateCalls).toBe(1);
    // The last connect replaced the real handlers with ones that do nothing.
    expect(workers[0]?.connects).toBe(2);
  });

  it('the timer of a second file starts at its own post and carries nothing over', async () => {
    const { client } = rig({ kind: 'silent' });
    const first = client.importBytes(bytes(), 'a.xlsx');
    await vi.advanceTimersByTimeAsync(30_001);
    await first;
    const watched = vi.fn();
    const second = client.importBytes(bytes(), 'a.xlsx').then(watched);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(watched).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(watched).toHaveBeenCalledTimes(1);
  });

  it('the worker never produces import_timeout: an answer carrying it is not passed on as a timeout', async () => {
    const { client } = rig({
      kind: 'answer',
      afterMs: 1,
      build: (id) => ({ id, type: 'import_timeout', rejection: { code: 'import_timeout', limitMs: 30000 } }),
    });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'unreadable' } });
  });
});

describe('ImportClient: worker failures are unreadable', () => {
  it('an error event', async () => {
    const { client, workers } = rig({ kind: 'error' });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(5);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  it('a messageerror event', async () => {
    const { client, workers } = rig({ kind: 'messageerror' });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(5);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  it('a fault answer, whatever its category and code', async () => {
    for (const fault of [
      { category: 'import', code: 'load_exception' },
      { category: 'import', code: 'network_disabled' },
      { category: 'engine', code: 'out_of_memory' },
    ]) {
      const { client, workers } = rig({ kind: 'answer', afterMs: 2, build: (id) => ({ id, type: 'fault', fault }) });
      const pending = client.importBytes(bytes(), 'book.xlsx');
      await vi.advanceTimersByTimeAsync(2);
      expect(await pending).toEqual({ ok: false, rejection: { code: 'unreadable' } });
      expect(workers[0]?.terminateCalls).toBe(1);
    }
  });

  it('a postMessage that throws is unreadable and its text does not reach the result', async () => {
    const { client, workers } = rig({ kind: 'throw' });
    const result = await client.importBytes(bytes(), `${MARKER}.xlsx`);
    expect(result).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(JSON.stringify(result)).not.toContain(MARKER);
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  // A missing Worker is not a rejection of the file: the page names Web Workers (13.5). Changed from
  // `unreadable` for PR #34 review round 1, blocking 1 (owner decision 2026-11-25, "Fix the group 20
  // review, models included").
  it('no Worker in this browser is unsupported, and a constructor that throws is unreadable', async () => {
    const none = new ImportClient({ createWorker: () => undefined });
    expect(await none.importBytes(bytes(), 'book.xlsx')).toEqual({ ok: false, unsupported: 'Web Workers' });
    const throwing = new ImportClient({
      createWorker: (): WorkerLike => {
        throw new Error(MARKER);
      },
    });
    const result = await throwing.importBytes(bytes(), `${MARKER}.xlsx`);
    expect(result).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(JSON.stringify(result)).not.toContain(MARKER);
  });

  it('a fault answer whose text holds a marker never reaches the result', async () => {
    const { client } = rig({
      kind: 'answer',
      afterMs: 1,
      build: (id) => ({ id, type: 'fault', fault: { category: 'import', code: 'load_exception' }, message: MARKER, stack: MARKER }),
    });
    const pending = client.importBytes(bytes(), `${MARKER}.xlsx`);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(JSON.stringify(result)).not.toContain(MARKER);
  });
});

describe('ImportClient: malformed message, id 0 (PR #31 review)', () => {
  // Reads the real import host: a malformed message gets a protocol fault with id 0.
  function hostAnswerToMalformed(): ImportResponse {
    const sent: ImportResponse[] = [];
    const port: ImportPort = {
      onmessage: null,
      postMessage: (message): void => {
        sent.push(message);
      },
    };
    attachImportHost(port);
    port.onmessage?.({ data: { type: 'import' } });
    const answer = sent[0];
    if (answer === undefined) throw new Error('no answer');
    return answer;
  }

  it('the import host answers a malformed message with id 0, which no client request uses', () => {
    expect(hostAnswerToMalformed()).toEqual({
      id: 0,
      type: 'fault',
      fault: { category: 'protocol', code: 'unexpected_message' },
    });
  });

  it('a protocol fault with id 0 from the host makes the import unreadable and terminates the worker', async () => {
    const { client, workers } = rig({ kind: 'silent' });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    workers[0]?.deliver(hostAnswerToMalformed());
    expect(await pending).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(workers[0]?.terminateCalls).toBe(1);
  });

  it('an id 0 answer that is not a fault is dropped', async () => {
    const { client, workers } = rig({ kind: 'silent' });
    const pending = client.importBytes(bytes(), 'book.xlsx');
    workers[0]?.deliver({ id: 0, type: 'imported', model: MODEL, notices: [] });
    expect(workers[0]?.terminateCalls).toBe(0);
    workers[0]?.deliver({ id: 1, type: 'imported', model: MODEL, notices: [] });
    expect(await pending).toEqual({ ok: true, model: MODEL, notices: [] });
  });
});
