// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookState } from '../client/workbookState';
import type { WorkbookModel } from '../model/workbook';
import type { RuleSpec } from '../rules/types';
import { FakeWorker } from '../testing/fakeWorker';
import { useRules } from './useRules';
import type { RulesHook } from './useRules';

// Task 14.1 (Requirement 12, criterion 8; design "Recheck"): `carryTo` is a thin dispatch of
// `rulesCarried` and starts no Check. Limit: the hook with a real WorkbookService and fake workers.

const MODEL: WorkbookModel = {
  fileName: 'carry.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } },
        { address: 'B1', kind: 'formula', formula: 'A1*2' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const DIRECTION: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'Sheet1', address: 'B1' },
};

class ImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    queueMicrotask(() => this.handlers?.message({ id, type: 'imported', model: MODEL, notices: [] }));
  }
  terminate(): void {}
}

function Harness(props: { service: WorkbookService; out: { current: RulesHook | null } }): null {
  const { service, out } = props;
  const [state, setState] = useState<WorkbookState>(service.state);
  useEffect(() => service.subscribe(setState), [service]);
  out.current = useRules({
    state,
    runScenario: (request) => service.runScenario(request),
    readState: () => service.state,
    watchState: (listener) => service.subscribe(listener),
  });
  return null;
}

afterEach(cleanup);

describe('useRules carryTo', () => {
  it('puts the given specs on the loaded workbook with fresh ids and starts no Check', async () => {
    const engine: FakeWorker[] = [];
    const service = new WorkbookService({
      engine: new EngineClient({
        createWorker: (): WorkerLike => {
          const worker = new FakeWorker();
          engine.push(worker);
          return worker;
        },
      }),
      importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker() }),
      ownsEngine: true,
      readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
    });
    const out: { current: RulesHook | null } = { current: null };
    render(<Harness service={service} out={out} />);
    const file = { name: 'a.xlsx', size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
    await act(async () => {
      await service.open({ kind: 'files', files: [file] });
    });
    await waitFor(() => expect(out.current?.phase).toBe('ready'));
    const sent = engine.reduce((n, w) => n + w.received.length, 0);
    const model = service.state.current?.model;
    expect(model).toBeDefined();
    act(() => {
      out.current?.carryTo(model as WorkbookModel, [DIRECTION, DIRECTION]);
    });
    expect(out.current?.rules.rules.map((e) => e.rule.id)).toEqual([1, 2]);
    expect(out.current?.rules.rules.every((e) => e.result === null)).toBe(true);
    expect(out.current?.rules.check).toBeNull();
    expect(engine.reduce((n, w) => n + w.received.length, 0)).toBe(sent);
  });
});
