// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkerHandlers, WorkerLike } from '../client/channel';
import { EngineClient } from '../client/EngineClient';
import { ImportClient } from '../client/ImportClient';
import { WorkbookService } from '../client/WorkbookService';
import type { WorkbookModel } from '../model/workbook';
import { initialRulesState } from '../rules/state/rulesState';
import type { RuleEntry, RulesState } from '../rules/state/rulesState';
import type { RuleSpec } from '../rules/types';
import { FakeWorker } from '../testing/fakeWorker';
import { App } from './App';
import { RulesPanel } from './RulesPanel';
import type { RulesBinding } from './useRules';

// Task 23.4. Limit: jsdom tests. The panel tests drive it with a hand-built rules binding; the App
// test uses a real WorkbookService with fake workers, so the engine host runs in process. No
// browser, no real Worker, and none of the four sample workbooks is loaded.

afterEach(cleanup);

const MODEL: WorkbookModel = {
  fileName: 'rules.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
        { address: 'B1', kind: 'formula', formula: 'A1+1' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const GOOD: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } },
  watched: { sheet: 'Sheet1', address: 'B1' },
};
const BAD: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'Nope', address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } },
  watched: { sheet: 'Sheet1', address: 'B1' },
};

function entry(id: number, spec: RuleSpec, result: RuleEntry['result'] = null): RuleEntry {
  return { rule: { id, revision: 0, spec }, result };
}

function binding(rules: RulesState, start = vi.fn()): RulesBinding {
  return {
    rules,
    phase: 'ready',
    findings: [],
    add: vi.fn(),
    change: vi.fn(),
    remove: vi.fn(),
    start,
  };
}

function state(entries: RuleEntry[], check: RulesState['check'] = null): RulesState {
  return { ...initialRulesState, workbookKey: MODEL, rules: entries, check };
}

describe('RulesPanel', () => {
  it('shows the no-rules text and no Check button when there are no rules', () => {
    render(<RulesPanel rules={binding(state([]))} model={MODEL} />);
    expect(screen.getByText('There are no rules to check.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
  });

  it('shows the Check button with a rule and loaded workbook, and starts one Check on a press', () => {
    const start = vi.fn();
    render(<RulesPanel rules={binding(state([entry(1, GOOD)]), start)} model={MODEL} />);
    expect(screen.queryByText('There are no rules to check.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check rules' }));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('shows no Check button while no workbook is loaded', () => {
    render(<RulesPanel rules={binding(state([entry(1, GOOD)]))} model={null} />);
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
  });

  it('hides the button while a Check runs and shows the progress text and the running rule', () => {
    const check = { id: 1, ruleIds: [1, 2], finished: 1, running: 2, paused: false };
    render(
      <RulesPanel
        rules={binding(state([entry(1, GOOD), entry(2, GOOD)], check))}
        model={MODEL}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
    const progress = screen.getByRole('status').textContent ?? '';
    expect(progress).toContain('1 of 2 rules');
    expect(progress).toContain('Sheet1!B1');
  });

  it('names the running rule by number when its binding does not resolve', () => {
    const check = { id: 1, ruleIds: [7], finished: 0, running: 7, paused: false };
    render(<RulesPanel rules={binding(state([entry(7, BAD)], check))} model={MODEL} />);
    expect(screen.getByRole('status').textContent).toBe('0 of 1 rules. Checking: Rule 7');
  });

  it('has no cancel or stop control while a Check runs', () => {
    const check = { id: 1, ruleIds: [1], finished: 0, running: 1, paused: false };
    render(<RulesPanel rules={binding(state([entry(1, GOOD)], check))} model={MODEL} />);
    const names = screen.getAllByRole('button').map((b) => (b.textContent ?? '').toLowerCase());
    expect(names.some((n) => /cancel|stop|abort/.test(n))).toBe(false);
    expect(names).not.toContain('check rules');
  });

  it('lists rules in the order given, one result view each', () => {
    const rules = [entry(3, GOOD), entry(1, BAD), entry(2, GOOD)];
    const { container } = render(<RulesPanel rules={binding(state(rules))} model={MODEL} />);
    const items = container.querySelectorAll('section > ol > li');
    expect(items).toHaveLength(3);
    expect(Array.from(items).every((li) => li.querySelector('.rule-result') !== null)).toBe(true);
    expect(within(items[1] as HTMLElement).getByText('Not checked yet')).toBeTruthy();
  });

  it('shows each Holds result with its tried count and raises no other status', () => {
    const holds = entry(1, GOOD, { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 4 });
    render(<RulesPanel rules={binding(state([holds]))} model={MODEL} />);
    expect(screen.getByText('Holds')).toBeTruthy();
    expect(screen.getByText(/Coldspot tried 4 scenarios/)).toBeTruthy();
    for (const word of ['Broken', "Can't test", 'Not run']) {
      expect(screen.queryByText(word)).toBeNull();
    }
  });

  it('shows no add option while no workbook is loaded', () => {
    render(<RulesPanel rules={binding(initialRulesState)} model={null} />);
    expect((screen.getByRole('button', { name: 'Add rule' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// ---- The panel inside the App, with a real service and fake workers ----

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

function createService(): WorkbookService {
  return new WorkbookService({
    engine: new EngineClient({ createWorker: (): WorkerLike => new FakeWorker() }),
    importer: new ImportClient({ createWorker: (): WorkerLike => new ImportWorker() }),
    ownsEngine: true,
    readBytes: () => Promise.resolve({ status: 'bytes', bytes: new ArrayBuffer(8) }),
  });
}

describe('RulesPanel in the App', () => {
  it('runs a Check only on the button and shows the result in the Rules panel, not the Findings panel', async () => {
    render(<App createService={createService} />);
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [new File(['x'], 'rules.xlsx')] } });
    await screen.findByRole('heading', { name: 'Say what should hold' });
    // Task 17.1: the bridge's "Workbook summary" region is gone, so the load is read from the Say_Screen.
    // Task 9.4 (Requirements 6.1, 6.9, 6.11, 6.13): the Say_Screen replaces the bridge's RulesPanel for
    // adding. Its empty list replaces the text "There are no rules to check.", and the rule is added
    // through the "Never goes down" card instead of the old editor's labelled fields. Every other
    // assertion (no Check from a load or an add, a Check only on the button, the result in the Rules
    // panel and not in the Findings panel) is unchanged. New tests: SayScreen.test.tsx, App.say.test.tsx.
    expect(document.querySelectorAll('.say-rule')).toHaveLength(0);
    // A load adds no rule and starts no Check.
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();

    const card = within(screen.getByRole('group', { name: 'Never goes down' }));
    const typeIn = (label: string, value: string): void => {
      fireEvent.change(card.getByLabelText(label), { target: { value } });
    };
    typeIn('Input cell', 'A1');
    typeIn('Try values for A1 smallest', '0');
    typeIn('Try values for A1 largest', '3');
    typeIn('Try values for A1 step', '1');
    typeIn('Watched cell', 'B1');
    fireEvent.click(card.getByRole('button', { name: 'Add rule' }));

    // Adding a rule starts no Check: the rule shows as not checked yet.
    expect(screen.getByText('Not checked yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check rules' }));

    // Task 13.10 (Requirements 10.4, 10.5; the Overview replaces the bridge after a Check): the result
    // shows in the Overview's rule list as "Holds, N scenarios tried", not in the old Rules panel. The
    // Check has ended when the Overview shows, which is what the "Check rules" button coming back said.
    // Unchanged: no Finding row, and no Rule_Result in the Findings panel (checked below on that view).
    const holds = await screen.findByText(/^Holds, [\d,]+ scenarios? tried$/);
    expect(document.querySelector('.overview-rules')?.contains(holds)).toBe(true);
    await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/));
    // The Findings panel is still reachable through the View_Switch (the bridge renders it). The
    // original assertions run there: no Finding row, the no-findings text, and no Rule_Result in it.
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    await waitFor(() => expect(document.title).toBe('Coldspot: Findings'));
    // Task 14.2 (rule of task 6.4, Requirement 12.9): the Findings panel now sits in the collapsed
    // "Sheet notes" disclosure of the Results_View, so the disclosure is opened first. Same assertions.
    fireEvent.click(screen.getByRole('button', { name: 'Sheet notes' }));
    const findingsPanel = screen.getByRole('region', { name: 'Findings' });
    expect(screen.queryAllByTestId('finding-row')).toHaveLength(0);
    expect(within(findingsPanel).getByTestId('no-findings')).toBeTruthy();
    expect(findingsPanel.textContent).not.toMatch(/Holds|scenarios? tried|Not checked yet/);
  });
});
