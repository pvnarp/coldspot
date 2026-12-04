// @vitest-environment jsdom
// PR #53 review round 1. Limit: jsdom with fake workers, so the engine host runs in process. The
// "frozen" harness stops passing the service state to React, which stands in for the time between
// a service notification and React's render of it. No browser and no real Worker.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BytesOutcome } from '../client/boundedBytes';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookState } from '../client/workbookState';
import type { WorkbookModel } from '../model/workbook';
import { BUNDLED_RULES } from '../rules/bundled/bundledRules';
import { noNumberFormats } from '../rules/number/source';
import { initialRulesState } from '../rules/state/rulesState';
import type { RuleEntry, RulesState } from '../rules/state/rulesState';
import type { RuleSpec } from '../rules/types';
import { buildRuleView } from '../rules/view/ruleView';
import type { RuleView } from '../rules/view/ruleView';
import { FakeWorker } from '../testing/fakeWorker';
import { RuleEditor } from './RuleEditor';
import { RuleResultView } from './RuleResultView';
import { RulesPanel } from './RulesPanel';
import { useRules } from './useRules';
import type { RulesBinding } from './useRules';

afterEach(cleanup);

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
        { address: 'C1', kind: 'formula', formula: 'A1*3' },
        { address: 'D1', kind: 'formula', formula: 'A1*4' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const direction = (watched: string, max = 10): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max, resolution: 1 } },
  watched: { sheet: 'Sheet1', address: watched },
});

// An importer that answers each open with a new model object, and can hold its answer.
class ImportWorker implements WorkerLike {
  private handlers: WorkerHandlers | undefined;
  private held: (() => void)[] = [];
  constructor(private readonly control: { hold: boolean }) {}
  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }
  postMessage(message: unknown): void {
    const id = (message as { id: number }).id;
    const answer = (): void => this.handlers?.message({ id, type: 'imported', model: structuredClone(MODEL), notices: [] });
    if (this.control.hold) this.held.push(answer);
    else queueMicrotask(answer);
    ImportWorker.last = this;
  }
  release(): void {
    for (const answer of this.held.splice(0)) answer();
  }
  terminate(): void {}
  static last: ImportWorker | undefined;
}

interface Rig {
  service: WorkbookService;
  engine: FakeWorker[];
  holdNextRun: { value: boolean };
  importControl: { hold: boolean };
  failNextRead: { value: boolean };
}

function rig(): Rig {
  const engine: FakeWorker[] = [];
  const holdNextRun = { value: false };
  const importControl = { hold: false };
  const failNextRead = { value: false };
  const service = new WorkbookService({
    engine: new EngineClient({
      createWorker: (): WorkerLike => {
        const worker = new FakeWorker({
          onRequest: (message) => {
            if ((message as { type: string }).type === 'run' && holdNextRun.value) {
              holdNextRun.value = false;
              return 'hold';
            }
            return 'host';
          },
        });
        engine.push(worker);
        return worker;
      },
    }),
    importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker(importControl) }),
    ownsEngine: true,
    readBytes: (): Promise<BytesOutcome> =>
      Promise.resolve(
        failNextRead.value
          ? { status: 'failed', rejection: { code: 'unreadable' } }
          : { status: 'bytes', bytes: new ArrayBuffer(8) },
      ),
  });
  return { service, engine, holdNextRun, importControl, failNextRead };
}

interface Out {
  current: RulesBinding | null;
  frozen: boolean;
}

function Harness(props: { service: WorkbookService; out: Out }): null {
  const { service, out } = props;
  const [state, setState] = useState<WorkbookState>(service.state);
  useEffect(
    () =>
      service.subscribe((next) => {
        if (!out.frozen) setState(next);
      }),
    [service, out],
  );
  out.current = useRules({
    state,
    runScenario: (request) => service.runScenario(request),
    readState: () => service.state,
    watchState: (listener) => service.subscribe(listener),
  });
  return null;
}

function mount(r: Rig): Out {
  const out: Out = { current: null, frozen: false };
  render(<Harness service={r.service} out={out} />);
  return out;
}

function binding(out: Out): RulesBinding {
  if (out.current === null) throw new Error('hook not rendered');
  return out.current;
}

// A sample now opens with preset rules (Requirement 39). These cases use the sample as a plain
// workbook, so they remove the presets first and then add their own rules.
function clearPresets(out: Out): void {
  const ids = binding(out).rules.rules.map((e) => e.rule.id);
  for (const id of ids) act(() => binding(out).remove(id));
}

function runs(r: Rig): number {
  return r.engine.reduce((n, w) => n + w.received.filter((m) => (m as { type: string }).type === 'run').length, 0);
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

// Loads a sample, adds one rule, and starts a Check whose first scenario answer is held.
async function heldCheck(r: Rig, out: Out): Promise<FakeWorker> {
  await act(async () => {
    await r.service.open({ kind: 'sample', id: 'commission-basic' });
  });
  await waitFor(() => expect(binding(out).phase).toBe('ready'));
  clearPresets(out);
  act(() => binding(out).add(direction('B1')));
  r.holdNextRun.value = true;
  act(() => binding(out).start());
  const worker = r.engine[0];
  if (worker === undefined) throw new Error('no engine worker');
  await waitFor(() => expect(worker.held).toHaveLength(1));
  return worker;
}

describe('PR #53 review round 1, blocking 1: a Check sends nothing while a file opens', () => {
  it('reads the live loading phase, not the last rendered one', async () => {
    const r = rig();
    const out = mount(r);
    const worker = await heldCheck(r, out);
    out.frozen = true;
    r.importControl.hold = true;
    void r.service.open({ kind: 'sample', id: 'planted-clean' });
    await waitFor(() => expect(r.service.state.phase).toBe('loading'));
    const before = runs(r);
    worker.release();
    await settle();
    expect(runs(r)).toBe(before);
    ImportWorker.last?.release();
  });
});

describe('PR #53 review round 1, blocking 2: a new workbook ends the old Check at once', () => {
  // The open waits for the held answer, so it is released while the open runs. With the live phase
  // read, the Check waits for the open; this test then checks that, once B is loaded and before
  // React renders B, the Check sees B as the live model and sends nothing more.
  it('stops sending once the live model is another workbook, before React renders it', async () => {
    const r = rig();
    const out = mount(r);
    const worker = await heldCheck(r, out);
    out.frozen = true;
    const opening = r.service.open({ kind: 'sample', id: 'planted-clean' });
    await waitFor(() => expect(r.service.state.phase).toBe('loading'));
    const before = runs(r);
    worker.release();
    await opening;
    expect(r.service.state.phase).toBe('ready');
    await settle();
    expect(runs(r)).toBe(before);
  });

  it('shows no rule of the old workbook beside the new model', () => {
    const other = structuredClone(MODEL);
    const rules: RulesState = { ...initialRulesState, workbookKey: MODEL, rules: [{ rule: { id: 1, revision: 0, spec: direction('B1') }, result: null }] };
    const { container } = render(<RulesPanel rules={panelBinding(rules)} model={other} />);
    expect(container.querySelectorAll('section > ol > li')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
  });
});

describe('PR #53 review round 1, should fix 1: the hook keeps results and findings across a rejected open', () => {
  it('keeps a known result through a rejected open, and passes the loaded findings through', async () => {
    const r = rig();
    const out = mount(r);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'commission-basic' });
    });
    await waitFor(() => expect(binding(out).phase).toBe('ready'));
    clearPresets(out);
    act(() => binding(out).add(direction('B1', 3)));
    act(() => binding(out).start());
    await waitFor(() => expect(binding(out).rules.check).toBeNull());
    const result = binding(out).rules.rules[0]?.result;
    expect(result?.status).toBe('holds');
    r.failNextRead.value = true;
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'planted-clean' });
    });
    expect(r.service.state.rejection).not.toBeNull();
    expect(binding(out).rules.rules[0]?.result).toBe(result);
    expect(binding(out).findings).toBe(r.service.state.current?.findings);
  });
});

function panelBinding(rules: RulesState): RulesBinding {
  return { rules, phase: 'ready', findings: [], add: vi.fn(), change: vi.fn(), remove: vi.fn(), start: vi.fn() };
}

function entry(id: number, spec: RuleSpec): RuleEntry {
  return { rule: { id, revision: 0, spec }, result: null };
}

describe('PR #53 review round 1, should fix 2: order, one view per row, and the running rule', () => {
  it('lists the rules in the given order by their own sentences, one result view each', () => {
    const rules: RulesState = {
      ...initialRulesState,
      workbookKey: MODEL,
      rules: [entry(3, direction('D1')), entry(1, direction('B1')), entry(2, direction('C1'))],
    };
    const { container } = render(<RulesPanel rules={panelBinding(rules)} model={MODEL} />);
    const items = Array.from(container.querySelectorAll('section > ol > li'));
    expect(items.map((li) => li.querySelectorAll('.rule-result').length)).toEqual([1, 1, 1]);
    const sentences = items.map((li) => li.querySelector('.rule-sentence')?.textContent ?? '');
    expect(sentences.map((s) => /Sheet1!([BCD])1/.exec(s)?.[1])).toEqual(['D', 'B', 'C']);
  });

  it('names the second rule while it runs, by its own sentence', () => {
    const check = { id: 1, ruleIds: [1, 2], finished: 1, running: 2, paused: false };
    const rules: RulesState = { ...initialRulesState, workbookKey: MODEL, rules: [entry(1, direction('B1')), entry(2, direction('C1'))], check };
    render(<RulesPanel rules={panelBinding(rules)} model={MODEL} />);
    const progress = screen.getByRole('status').textContent ?? '';
    expect(progress).toContain('Sheet1!C1');
    expect(progress).not.toContain('Sheet1!B1');
  });
});

describe('PR #53 review round 1, should fix 3: bundled edits and Not_Run reasons', () => {
  it('sends the edited watched cell of every Bundled_Rule, and removes it by its own id', () => {
    for (const bundled of BUNDLED_RULES) {
      cleanup();
      const onChange = vi.fn<(id: number, spec: RuleSpec) => void>();
      const onRemove = vi.fn<(id: number) => void>();
      render(<RuleEditor hasWorkbook={true} rule={{ id: 9, revision: 0, spec: bundled.spec }} onAdd={vi.fn()} onChange={onChange} onRemove={onRemove} />);
      fireEvent.change(screen.getByLabelText('Watched cell cell'), { target: { value: 'Z99' } });
      fireEvent.click(screen.getByText('Change rule'));
      expect(onChange).toHaveBeenCalledTimes(1);
      const [id, spec] = onChange.mock.calls[0] ?? [];
      expect(id).toBe(9);
      expect(spec).toEqual({ ...bundled.spec, watched: { ...('watched' in bundled.spec ? bundled.spec.watched : {}), address: 'Z99' } });
      fireEvent.click(screen.getByText('Remove rule'));
      expect(onRemove).toHaveBeenCalledWith(9);
    }
  });

  it('shows each Not_Run reason it is given, in order', () => {
    const view: RuleView = {
      ...buildRuleView({ id: 1, revision: 0, spec: direction('B1') }, { ruleId: 1, revision: 0, status: 'notRun', scenariosTried: 0 }, undefined, [], noNumberFormats),
      notRun: ['First reason.', 'Second reason.'],
    };
    const { container } = render(<RuleResultView view={view} />);
    expect(Array.from(container.querySelectorAll('.rule-not-run > li')).map((li) => li.textContent)).toEqual(['First reason.', 'Second reason.']);
  });
});

describe('PR #53 review round 1, should fix 4: a new-rule draft stays with its workbook', () => {
  it('clears the draft when another workbook loads, and keeps it when the same one stays', () => {
    const rules: RulesState = { ...initialRulesState, workbookKey: MODEL };
    const { rerender } = render(<RulesPanel rules={panelBinding(rules)} model={MODEL} />);
    const form = (): HTMLElement => screen.getByRole('form', { name: 'New rule' });
    fireEvent.change(within(form()).getByLabelText('Watched cell cell'), { target: { value: 'Payroll!B2' } });
    rerender(<RulesPanel rules={panelBinding({ ...rules })} model={MODEL} />);
    expect((within(form()).getByLabelText('Watched cell cell') as HTMLInputElement).value).toBe('Payroll!B2');
    const other = structuredClone(MODEL);
    rerender(<RulesPanel rules={panelBinding({ ...rules, workbookKey: other })} model={other} />);
    expect((within(form()).getByLabelText('Watched cell cell') as HTMLInputElement).value).toBe('');
  });
});

describe('PR #53 review round 1, should fix 5: a Broken value keeps its spaces', () => {
  it('shows the expected and actual values and the input lines with their whitespace kept', () => {
    const view: RuleView = {
      ...buildRuleView({ id: 1, revision: 0, spec: direction('B1') }, null, undefined, [], noNumberFormats),
      broken: { cell: 'Sheet1!B1', inputs: ['A  B'], narrowingNote: null, expected: 'A B', actual: 'A  B', notAProof: 'Not a proof.' },
    };
    const { container } = render(<RuleResultView view={view} />);
    for (const selector of ['.rule-expected', '.rule-actual', '.rule-breaking-input li']) {
      const element = container.querySelector(selector) as HTMLElement | null;
      expect(element, selector).not.toBeNull();
      expect(element?.style.whiteSpace, selector).toBe('pre-wrap');
    }
  });
});

describe('PR #53 review round 2, should fix 3: a waiting Check pauses, then ends or resumes', () => {
  it('pauses during the open and ends, while still frozen, once another workbook is loaded', async () => {
    const r = rig();
    const out = mount(r);
    const worker = await heldCheck(r, out);
    out.frozen = true;
    r.importControl.hold = true;
    const opening = r.service.open({ kind: 'sample', id: 'planted-clean' });
    await waitFor(() => expect(r.service.state.phase).toBe('loading'));
    act(() => worker.release());
    await waitFor(() => expect(binding(out).rules.check?.paused).toBe(true));
    r.importControl.hold = false;
    act(() => ImportWorker.last?.release());
    await act(async () => {
      await opening;
    });
    await waitFor(() => expect(binding(out).rules.check).toBeNull());
    expect(binding(out).rules.rules[0]?.result).toBeNull();
  });

  it('resumes on the same workbook after a rejected open and reaches its result', async () => {
    const r = rig();
    const out = mount(r);
    const worker = await heldCheck(r, out);
    out.frozen = true;
    r.failNextRead.value = true;
    const opening = r.service.open({ kind: 'sample', id: 'planted-clean' });
    await waitFor(() => expect(r.service.state.phase).toBe('loading'));
    act(() => worker.release());
    await act(async () => {
      await opening;
    });
    await waitFor(() => expect(binding(out).rules.check).toBeNull());
    expect(binding(out).rules.rules[0]?.result?.status).toBe('holds');
  });
});

describe('PR #53 review round 2, should fix 1: a press with another workbook live changes nothing', () => {
  it('keeps the old results and starts no Check when the live model is not the store key', async () => {
    const r = rig();
    const out = mount(r);
    await act(async () => {
      await r.service.open({ kind: 'sample', id: 'commission-basic' });
    });
    await waitFor(() => expect(binding(out).phase).toBe('ready'));
    clearPresets(out);
    act(() => binding(out).add(direction('B1', 3)));
    act(() => binding(out).start());
    await waitFor(() => expect(binding(out).rules.check).toBeNull());
    const before = binding(out).rules;
    out.frozen = true;
    await r.service.open({ kind: 'sample', id: 'planted-clean' });
    act(() => binding(out).start());
    expect(binding(out).rules).toBe(before);
  });
});

describe('PR #53 review round 2, should fix 2: the panel takes no add while the store catches up', () => {
  it('shows no empty message and disables add when the store key is another model', () => {
    const other = structuredClone(MODEL);
    render(<RulesPanel rules={panelBinding({ ...initialRulesState, workbookKey: MODEL })} model={other} />);
    expect(screen.queryByText('There are no rules to check.')).toBeNull();
    expect((within(screen.getByRole('form', { name: 'New rule' })).getByText('Add rule') as HTMLButtonElement).disabled).toBe(true);
  });
});
