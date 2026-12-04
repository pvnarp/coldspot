// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { noNumberFormats } from '../../rules/number/source';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { ResolvedBinding, Rule, RuleResult, RuleSpec } from '../../rules/types';
import { detailView } from '../../rules/view/detailView';
import { FindingDetail } from './FindingDetail';
import { ResultsView } from './ResultsView';

// Tasks 19.6 and 19.7 (review round 3, findings 6 and 7): the markup of the split detail header and
// of the status-coloured count pills. Limit: jsdom and literal props; the colours are checked by the
// stylesheet scan in src/app/styles/reviewR3.test.ts, and no layout is computed here.

afterEach(cleanup);

const cell = (sheet: string, address: string): { sheet: string; address: string } => ({ sheet, address });
const probe = { min: 10_000_000, max: 20_000_000, resolution: 1_000_000 };
const RULE: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: cell('Tracker', 'M21'),
    base: { cell: cell('Tracker', 'B19'), probe },
    refund: cell('Tracker', 'B20'),
    rebooking: cell('Tracker', 'B21'),
    refundAmount: { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 },
    money: true,
  },
};
const BINDING: ResolvedBinding = {
  kind: 'offsetting',
  watched: cell('Tracker', 'M21'),
  base: { cell: cell('Tracker', 'B19'), load: 12_000_000, probe },
  refund: cell('Tracker', 'B20'),
  rebooking: cell('Tracker', 'B21'),
  refundLoad: 0,
  rebookingLoad: 0,
  refundAmount: { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 },
};
const RESULT: RuleResult = {
  ruleId: 1,
  revision: 0,
  status: 'broken',
  scenariosTried: 1,
  broken: {
    cell: cell('Tracker', 'M21'),
    inputs: [
      { cell: cell('Tracker', 'B19'), value: 10_000_000 },
      { cell: cell('Tracker', 'B20'), value: -5_000_000 },
      { cell: cell('Tracker', 'B21'), value: 5_000_000 },
    ],
    expected: { kind: 'observed', value: { kind: 'number', value: 6701.925706 } },
    actual: { kind: 'number', value: 10052.888559 },
    note: 'noNarrowing',
  },
};

describe('Finding_Detail header (finding 6)', () => {
  it('draws a sans "Broken" pill and a separate ref chip, and keeps the one readable "Broken at" text', () => {
    const view = detailView(RULE, RESULT, BINDING, noNumberFormats);
    if (view === null) throw new Error('no detail view');
    const { container } = render(<FindingDetail detail={view} onBack={() => undefined} writeText={() => Promise.resolve(true)} />);
    const pill = container.querySelector('.detail-broken-pill');
    expect(pill?.textContent).toBe('Broken');
    const chip = container.querySelector('.detail-ref-chip');
    expect(chip?.textContent).toBe('Tracker!M21');
    expect(chip?.getAttribute('aria-hidden')).toBe('true');
    // The text that tests and the browser tests read is still one run in one element.
    expect(screen.getByText(/^Broken at Tracker!M21$/).className).toBe('detail-broken-text');
    // Assistive technology reads the full text once: the pill word and the chip are hidden from it.
    expect(pill?.querySelector('[aria-hidden="true"]')?.textContent).toBe('Broken');
  });
});

const num = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'number', value: 5 } });
const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [{ name: 'S', visibility: 'visible', cells: [num('A1'), fx('B1'), fx('D1')] }],
  names: [],
  externalLinks: [],
};
const dir = (watched: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'S', address: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'S', address: watched },
});
const entry = (id: number, watched: string, result: Partial<RuleResult>): RuleEntry => ({
  rule: { id, revision: 0, spec: dir(watched) },
  result: { ruleId: id, revision: 0, scenariosTried: 2000, ...result } as RuleResult,
});

describe('Findings count pills (finding 7)', () => {
  it('give each pill the class of its status, keeping the text', () => {
    const broken: Partial<RuleResult> = {
      status: 'broken',
      broken: {
        cell: { sheet: 'S', address: 'B1' },
        inputs: [{ cell: { sheet: 'S', address: 'A1' }, value: 6 }],
        pair: { from: 5, raised: 6 },
        expected: { kind: 'notBelow', value: 9 },
        actual: { kind: 'number', value: 3 },
      },
    };
    render(
      <ResultsView
        model={MODEL}
        findings={[]}
        partialLoad={null}
        entries={[entry(1, 'B1', broken), entry(2, 'D1', { status: 'holds' })]}
        macros={null}
        recheck={{ busy: false, problem: null, onOpen: () => undefined }}
        onSwitch={() => undefined}
        onDetail={() => undefined}
        onFix={() => undefined}
        onAddRule={() => undefined}
      />,
    );
    expect(screen.getByText('1 broken').className).toContain('count-pill-broken');
    expect(screen.getByText('1 holds').className).toContain('count-pill-holds');
    expect(screen.getByText('1 broken').className).toContain('count-pill ');
  });
});
