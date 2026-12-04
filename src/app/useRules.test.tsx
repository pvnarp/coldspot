// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BytesOutcome } from '../client/boundedBytes';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookState } from '../client/workbookState';
import type { WorkbookModel } from '../model/workbook';
import type { RuleSpec } from '../rules/types';
import { FakeWorker } from '../testing/fakeWorker';
import { useRules } from './useRules';
import type { RulesBinding } from './useRules';

// Task 23.1. The hook is driven through a real WorkbookService with fake workers, so the engine
// host runs in process. Limit: this shows the hook's control flow, not a browser's Worker.

const MODEL: WorkbookModel = {
  fileName: 'rules.xlsx',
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

interface Rig {
  service: WorkbookService;
  engine: FakeWorker[];
  failNextRead: { value: boolean };
}

function rig(): Rig {
  const engine: FakeWorker[] = [];
  const failNextRead = { value: false };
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
    readBytes: (): Promise<BytesOutcome> =>
      Promise.resolve(
        failNextRead.value
          ? { status: 'failed', rejection: { code: 'unreadable' } }
          : { status: 'bytes', bytes: new ArrayBuffer(8) },
      ),
  });
  return { service, engine, failNextRead };
}

function Harness(props: { service: WorkbookService; out: { current: RulesBinding | null } }): null {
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

function mount(r: Rig): { current: RulesBinding | null } {
  const out: { current: RulesBinding | null } = { current: null };
  render(<Harness service={r.service} out={out} />);
  return out;
}

function binding(out: { current: RulesBinding | null }): RulesBinding {
  if (out.current === null) throw new Error('hook not rendered');
  return out.current;
}

// A sample now opens with preset rules (Requirement 39). These cases use the sample as a plain
// workbook, so they remove the presets first and then add their own rules.
function clearPresets(out: { current: RulesBinding | null }): void {
  const ids = binding(out).rules.rules.map((e) => e.rule.id);
  for (const id of ids) act(() => binding(out).remove(id));
}

function runsSent(r: Rig): number {
  return r.engine.reduce((n, w) => n + w.received.length, 0);
}

afterEach(() => {
  cleanup();
});

describe('useRules', () => {
  it('loading a sample adds its Bundled_Rules and starts no Check', async () => {
    const r = rig();
    const out = mount(r);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'planted-more-sales-less-pay' });
    });
    await waitFor(() => expect(binding(out).rules.rules).toHaveLength(1));
    expect(binding(out).rules.check).toBeNull();
    expect(binding(out).rules.rules.every((e) => e.result === null)).toBe(true);
    expect(runsSent(r)).toBe(1);
  });

  it('a user file adds no rules', async () => {
    const r = rig();
    const out = mount(r);
    const file = { name: 'a.xlsx', size: 8, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } as unknown as File;
    await act(async () => {
      await r.service.open({ kind: 'files', files: [file] });
    });
    await waitFor(() => expect(binding(out).phase).toBe('ready'));
    expect(binding(out).rules.rules).toHaveLength(0);
  });

  it('a rejected open keeps the rules', async () => {
    const r = rig();
    const out = mount(r);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'planted-more-sales-less-pay' });
    });
    await waitFor(() => expect(binding(out).rules.rules).toHaveLength(1));
    const before = binding(out).rules.rules;
    r.failNextRead.value = true;
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'planted-clean' });
    });
    expect(binding(out).phase).toBe('ready');
    expect(binding(out).rules.rules).toEqual(before);
  });

  it('add, change and remove start no Check', async () => {
    const r = rig();
    const out = mount(r);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'commission-basic' });
    });
    await waitFor(() => expect(binding(out).phase).toBe('ready'));
    clearPresets(out);
    const sent = runsSent(r);
    act(() => binding(out).add(DIRECTION));
    expect(binding(out).rules.rules).toHaveLength(1);
    const id = binding(out).rules.rules[0]?.rule.id ?? -1;
    act(() => binding(out).change(id, DIRECTION));
    expect(binding(out).rules.rules[0]?.rule.revision).toBe(1);
    act(() => binding(out).remove(id));
    expect(binding(out).rules.rules).toHaveLength(0);
    expect(binding(out).rules.check).toBeNull();
    expect(binding(out).rules.nextCheckId).toBe(1);
    expect(runsSent(r)).toBe(sent);
  });

  it('pressing start runs one Check, and a second press while it runs starts none', async () => {
    const r = rig();
    const out = mount(r);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'commission-basic' });
    });
    await waitFor(() => expect(binding(out).phase).toBe('ready'));
    clearPresets(out);
    act(() => binding(out).add(DIRECTION));
    const sent = runsSent(r);
    act(() => {
      binding(out).start();
      binding(out).start();
    });
    expect(binding(out).rules.nextCheckId).toBe(2);
    await waitFor(() => expect(binding(out).rules.check).toBeNull());
    const result = binding(out).rules.rules[0]?.result;
    expect(result).not.toBeNull();
    expect(result?.status).toBe('holds');
    expect(runsSent(r)).toBeGreaterThan(sent);
    expect(binding(out).rules.nextCheckId).toBe(2);
  });

  it('start does nothing with no rules', async () => {
    const r = rig();
    const out = mount(r);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'commission-basic' });
    });
    await waitFor(() => expect(binding(out).phase).toBe('ready'));
    clearPresets(out);
    act(() => binding(out).start());
    expect(binding(out).rules.check).toBeNull();
    expect(binding(out).rules.nextCheckId).toBe(1);
  });

  it('exposes the findings of the loaded workbook', async () => {
    const r = rig();
    const out = mount(r);
    expect(binding(out).findings).toEqual([]);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'commission-basic' });
    });
    await waitFor(() => expect(binding(out).phase).toBe('ready'));
    clearPresets(out);
    expect(Array.isArray(binding(out).findings)).toBe(true);
  });
});
