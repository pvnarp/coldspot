// @vitest-environment jsdom
// PR #53 review round 2, blocking 1: a watcher hears about a service that is installed or detached,
// so a Check waiting on a load is woken to recheck its workbook. Limit: fake workers, jsdom.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BytesOutcome } from '../client/boundedBytes';
import type { WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookState } from '../client/workbookState';
import { initialWorkbookState } from '../client/workbookState';
import { FakeWorker } from '../testing/fakeWorker';
import { useWorkbookService } from './useWorkbookService';
import type { WorkbookServiceBinding } from './useWorkbookService';

afterEach(cleanup);

function service(): WorkbookService {
  return new WorkbookService({
    engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker() }),
    importer: new ImportClient({ createWorker: (): WorkerLike => new FakeWorker() }),
    readBytes: (): Promise<BytesOutcome> => Promise.resolve({ status: 'failed', rejection: { code: 'unreadable' } }),
  });
}

function Probe(props: { create: () => WorkbookService; out: { current: WorkbookServiceBinding | null } }): null {
  props.out.current = useWorkbookService(props.create);
  return null;
}

describe('PR #53 review round 2, blocking 1: watchers hear a service change', () => {
  it('passes the new service state on a replacement and the no-service state on unmount', () => {
    const first = service();
    const second = service();
    const createFirst = (): WorkbookService => first;
    const createSecond = (): WorkbookService => second;
    const out: { current: WorkbookServiceBinding | null } = { current: null };
    const { rerender, unmount } = render(<Probe create={createFirst} out={out} />);
    const heard: WorkbookState[] = [];
    out.current?.watchState((state) => heard.push(state));
    rerender(<Probe create={createSecond} out={out} />);
    expect(heard.at(-1)).toBe(second.state);
    expect(out.current?.readState()).toBe(second.state);
    unmount();
    expect(heard.at(-1)).toBe(initialWorkbookState);
  });
});
