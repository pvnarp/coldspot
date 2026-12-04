// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { noNumberFormats } from '../../rules/number/source';
import type { ResolvedBinding, Rule, RuleResult } from '../../rules/types';
import { detailView } from '../../rules/view/detailView';
import { FileExtrasContext, FileLine, FileNameContext } from '../parts/FileLine';
import { HeatButton } from '../parts/HeatButton';
import { RefText, splitRefs } from '../parts/RefText';
import { VerdictCard } from '../parts/VerdictCard';
import { CheckingScreen } from './CheckingScreen';
import { FindingDetail } from './FindingDetail';
import { FooterCredit } from './FooterCredit';
import { WhatNext } from './WhatNext';

// Spec cold-read-design, Requirement 34 (task group 22). Limit: jsdom and literal props; nothing here
// shows how a screen is painted. The browser checks are in e2e-guided/round4b.spec.ts.

afterEach(cleanup);

describe('G5, H1: RefText', () => {
  it('wraps each cell address in a ref chip and keeps the text content', () => {
    const text = "S!B1 should never go down when 'My sheet'!A1:A9 goes up.";
    const { container } = render(<p>{<RefText text={text} />}</p>);
    expect(container.textContent).toBe(text);
    expect(Array.from(container.querySelectorAll('.ref')).map((r) => r.textContent)).toEqual(['S!B1', "'My sheet'!A1:A9"]);
  });

  it('leaves text with no address alone', () => {
    expect(splitRefs('Nothing here!')).toEqual([{ text: 'Nothing here!', ref: false }]);
    expect(splitRefs('')).toEqual([]);
  });
});

describe('J2, G1: the verdict card', () => {
  it('makes the sentence the h1 on the Overview, with the small line and no other heading', () => {
    render(
      <FileNameContext.Provider value="book.xlsx">
        <VerdictCard sentence="1 of 1 rule broke. X." small="A rule." />
      </FileNameContext.Provider>,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('1 of 1 rule broke. X.');
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(document.querySelector('.verdict-small')?.textContent).toBe('A rule.');
    expect(document.querySelector('.workbook-name')?.textContent).toBe('book.xlsx');
  });

  it('holds the label as the h1 and the sentence as a paragraph on the Results_View', () => {
    render(<VerdictCard label="Findings" sentence="1 of 1 rule broke." small={null} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Findings');
    expect(document.querySelector('p.verdict-big')?.textContent).toBe('1 of 1 rule broke.');
    expect(document.querySelector('.verdict-small')).toBeNull();
  });
});

describe('I2: the What next card', () => {
  it('has an h2, a line, "Try another sample" for Step 1 and the one Heat_Button "Add a rule"', () => {
    const onAdd = vi.fn();
    const onTry = vi.fn();
    const { container } = render(<WhatNext onAddRule={onAdd} onTryAnother={onTry} />);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('What next');
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try another sample' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }));
    expect(onTry).toHaveBeenCalledOnce();
    expect(onAdd).toHaveBeenCalledOnce();
  });
});

describe('A3: the file line', () => {
  it('keeps the exact name, and has a plain variant for Step 2', () => {
    const extras = { detail: 'Tracker, 189 formula cells', onChange: vi.fn() };
    render(
      <FileNameContext.Provider value="book.xlsx">
        <FileExtrasContext.Provider value={extras}>
          <FileLine withChange />
          <FileLine plain />
        </FileExtrasContext.Provider>
      </FileNameContext.Provider>,
    );
    const names = Array.from(document.querySelectorAll('.workbook-name'));
    expect(names.map((n) => n.textContent)).toEqual(['book.xlsx', 'book.xlsx']);
    expect(names[0]?.classList.contains('file-line-plain')).toBe(false);
    expect(names[1]?.classList.contains('file-line-plain')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(extras.onChange).toHaveBeenCalledOnce();
  });
});

describe('A1: the footer', () => {
  it('has the brand with the ghost mark, the start button and source link, then the fine print (round 5)', () => {
    const { container } = render(<FooterCredit onStart={() => undefined} />);
    expect(container.querySelector('.appfoot-brand .brand-mark svg')?.getAttribute('aria-hidden')).toBe('true');
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons.map((b) => b.textContent)).toEqual(['Start a check']);
    const links = Array.from(container.querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Source on GitHub']);
    for (const a of links) expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(container.querySelector('.appfoot-privacy')?.textContent).toBe('Runs in your browser. Your sheet never leaves your device.');
    expect(container.querySelector('.appfoot-credit')?.textContent).toMatch(/^Open source under GPLv3\./);
  });
});

describe('H4: the heat button with an icon keeps its name', () => {
  it('draws the icon aria-hidden before the label', () => {
    render(<HeatButton label="Copy the breaking input" onClick={() => undefined} icon={<svg />} />);
    const button = screen.getByRole('button', { name: 'Copy the breaking input' });
    expect(button.querySelector('.btn-icon')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('F1, F2, J1: the Checking_Screen', () => {
  const base = { finished: 0, total: 1, runningSentence: 'A rule', budget: 2000, reduced: false } as const;

  it('reads "{n} of {m} scenarios run" with the planned runs, and fills the meter from 0 to 100', () => {
    const rows = [0, 20, 39, 78].map((n) => {
      const { container, unmount } = render(<CheckingScreen {...base} planned={78} ruleTried={n} />);
      const out = {
        n: container.querySelector('.bignum .n')?.textContent,
        of: container.querySelector('.bignum .of')?.textContent,
        now: container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'),
      };
      unmount();
      return out;
    });
    expect(rows.map((r) => r.of)).toEqual(Array(4).fill('of 78 scenarios run'));
    expect(rows.map((r) => r.n)).toEqual(['0', '20', '39', '78']);
    expect(rows.map((r) => r.now)).toEqual(['0', '25', '50', '100']);
  });

  it('sums the planned runs of several rules, reads 100 when the check has ended, and never says "tried"', () => {
    const { container } = render(<CheckingScreen {...base} total={2} finished={2} planned={156} triedDone={3} ruleTried={0} />);
    expect(container.querySelector('.bignum .of')?.textContent).toBe('of 156 scenarios run');
    expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('100');
    expect(container.querySelector('.bignum')?.textContent).not.toMatch(/tried/);
  });

  it('keeps the live region and the budget line in the page, and puts the hint after the meter', () => {
    const { container } = render(<CheckingScreen {...base} planned={78} />);
    expect(container.querySelector('[aria-live]')?.textContent).toBe('0 of 1 rules');
    expect(container.querySelector('.checking-budget')?.textContent).toBe('Coldspot tries up to 2,000 scenarios for each rule.');
    const kids = Array.from(container.querySelector('.screen-checking')?.children ?? []).map((k) => k.className);
    expect(kids.indexOf('checking-running hint')).toBeGreaterThan(kids.indexOf('bigmeter'));
  });
});

describe('H1 to H4, J5: the Finding_Detail', () => {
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
    scenariosTried: 78,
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
  const view = detailView(RULE, RESULT, BINDING, noNumberFormats);
  if (view === null) throw new Error('no detail view');

  it('puts the text button first, the means sentence as the lead, and the rule as the h1 with chips', () => {
    render(<FindingDetail detail={view} means="Pay in Tracker!M21 goes up by $3,350.96." onBack={() => undefined} />);
    const card = document.querySelector('.detail-summary-card') as HTMLElement;
    const kids = Array.from(card.children).map((k) => k.className);
    expect(kids[0]).toBe('detail-top');
    expect(card.querySelector('.detail-means')?.textContent).toBe('Pay in Tracker!M21 goes up by $3,350.96.');
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.className).toContain('detail-rq');
    expect(h1.textContent).toBe(view.heading);
    expect(h1.querySelectorAll('.ref').length).toBeGreaterThan(0);
    expect(card.querySelector('.detail-why')?.textContent).toBe(view.why);
  });

  it('shows the Why_Line once, as the lead, when there is no means sentence', () => {
    render(<FindingDetail detail={view} onBack={() => undefined} />);
    expect(document.querySelectorAll('.detail-why')).toHaveLength(0);
    expect(document.querySelector('.detail-means')?.textContent).toBe(view.why);
  });

  it('names the roles of the three inputs, and only for this rule kind', () => {
    expect(view.inputRows.map((r) => r.role)).toEqual(['Base', 'Refund', 'Rebooking']);
    const direction: Rule = {
      id: 2,
      revision: 0,
      spec: { kind: 'direction', input: { cell: cell('S', 'A1'), probe }, watched: cell('S', 'B1') },
    };
    const result: RuleResult = {
      ruleId: 2,
      revision: 0,
      status: 'broken',
      scenariosTried: 3,
      broken: {
        cell: cell('S', 'B1'),
        inputs: [{ cell: cell('S', 'A1'), value: 6 }],
        pair: { from: 5, raised: 6 },
        expected: { kind: 'notBelow', value: 9 },
        actual: { kind: 'number', value: 3 },
      },
    };
    expect(detailView(direction, result, undefined, noNumberFormats)?.inputRows.map((r) => r.role)).toEqual([null]);
  });

  it('puts the foot with the Copy button after the input rows and before the caveat and the tried strip', () => {
    render(<FindingDetail detail={view} onBack={() => undefined} />);
    const card = document.querySelector('.detail-input-card') as HTMLElement;
    const kids = Array.from(card.children).map((k) => k.className);
    const at = (part: string): number => kids.findIndex((c) => c.includes(part));
    expect(at('detail-breaking-input')).toBeLessThan(at('detail-actions'));
    expect(at('detail-actions')).toBeLessThan(at('detail-not-proof'));
    expect(card.querySelector('.detail-actions .why')?.textContent).toBe('Paste it into the sheet to see the break yourself.');
    expect(card.querySelector('.detail-actions .heat-button .btn-icon')).not.toBeNull();
  });
});
