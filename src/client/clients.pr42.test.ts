import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { EngineFailure } from '../model/rejections';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import { FakeWorker } from '../testing/fakeWorker';
import { FAULT_CODES, WORKER_FAULT_CODES } from '../worker/protocol';
import type { WorkerHandlers, WorkerLike } from './channel';
import { EngineClient, EngineFailureError } from './EngineClient';
import { ImportClient } from './ImportClient';

// PR #42 review round 1, blocking: task 3.2 (rules-check CR-5) added the page-only code
// rules_exception to FAULT_CODES, and both worker clients checked worker replies against that list,
// so a worker that answered with rules_exception was believed. The worker protocol stays as spec 1
// built it (rules-check design, "Worker protocol ... None. As is"): only the seven worker codes are
// read from a worker, and anything else is unexpected_message.

let consoleSpies: MockInstance[] = [];
beforeEach(() => {
  consoleSpies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  for (const spy of consoleSpies) spy.mockRestore();
  vi.useRealTimers();
});

describe('the worker fault codes stay the seven spec 1 codes', () => {
  it('are FAULT_CODES without rules_exception, frozen', () => {
    expect([...WORKER_FAULT_CODES]).toEqual([
      'load_exception',
      'run_exception',
      'restore_exception',
      'out_of_memory',
      'license',
      'unexpected_message',
      'network_disabled',
    ]);
    expect([...FAULT_CODES]).toEqual([...WORKER_FAULT_CODES, 'rules_exception']);
    expect(Object.isFrozen(WORKER_FAULT_CODES)).toBe(true);
  });
});

describe('a worker that answers with rules_exception is not believed', () => {
  it.each(['engine', 'rules'])('EngineClient reads a %s/rules_exception fault as unexpected_message', async (category) => {
    const failures: EngineFailure[] = [];
    const client = new EngineClient({
      createWorker: (): WorkerLike =>
        new FakeWorker({
          onRequest: (message) => ({
            respond: { id: (message as { id: number }).id, type: 'fault', fault: { category, code: 'rules_exception' } },
          }),
        }),
    });
    client.onFailure((failure) => failures.push(failure));
    const error = await client.load({ fileName: 'a.xlsx', date1904: false, sheets: [], names: [], externalLinks: [] }, []).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(EngineFailureError);
    expect((error as EngineFailureError).failure).toEqual({ kind: 'fault', code: 'unexpected_message' });
    expect(failures).toEqual([{ kind: 'fault', code: 'unexpected_message' }]);
  });

  it.each(['import', 'rules'])('ImportClient reports an %s/rules_exception fault as unexpected_message', async (category) => {
    vi.useFakeTimers();
    let handlers: WorkerHandlers | undefined;
    const worker: WorkerLike = {
      connect: (h: WorkerHandlers): void => {
        handlers = h;
      },
      postMessage: (message: unknown): void => {
        const id = (message as { id: number }).id;
        setTimeout(() => handlers?.message({ id, type: 'fault', fault: { category, code: 'rules_exception' } }), 1);
      },
      terminate: (): void => undefined,
    };
    const client = new ImportClient({ createWorker: (): WorkerLike => worker });
    const codes: string[] = [];
    client.onWorkerFailure((code) => codes.push(code));
    const pending = client.importBytes(new ArrayBuffer(8), 'book.xlsx');
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, rejection: { code: 'unreadable' } });
    expect(codes).toEqual(['unexpected_message']);
  });
});
