// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellModel, WorkbookModel } from '../model/workbook';
import type { RuleEntry } from '../rules/state/rulesState';
import type { RuleResult, RuleSpec } from '../rules/types';
import { mapView } from '../rules/view/mapTiles';
import { testableCount } from '../rules/view/testableCount';
import { Overview } from './screens/Overview';
import { ResultsView } from './screens/ResultsView';
import { SayScreen } from './screens/SayScreen';

// Task 24.9 (WCAG 2.5.3, label in name). On Overview, Findings and Step 2 every button and link has an
// accessible name that contains its visible text (case-insensitive, whitespace collapsed). Visible text
// leaves out aria-hidden parts, the visually hidden `.vh` parts and the clipped `.view-switch-mark`
// ("(current)"), which jsdom cannot see through CSS.
// Limit: jsdom, so the visible text is read from the markup, not from what is drawn.

afterEach(cleanup);

const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [{ name: 'S', visibility: 'visible', cells: [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } }, fx('B1'), fx('C1'), fx('D1')] }],
  names: [],
  externalLinks: [],
};
const dir = (watched: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'S', address: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'S', address: watched },
});
function entry(id: number, watched: string, result: Partial<RuleResult> | null): RuleEntry {
  return {
    rule: { id, revision: 0, spec: dir(watched) },
    result: result === null ? null : ({ ruleId: id, revision: 0, scenariosTried: 2000, ...result } as RuleResult),
  };
}
const BROKEN: Partial<RuleResult> = {
  status: 'broken',
  broken: {
    cell: { sheet: 'S', address: 'B1' },
    inputs: [{ cell: { sheet: 'S', address: 'A1' }, value: 6 }],
    pair: { from: 5, raised: 6 },
    expected: { kind: 'notBelow', value: 9 },
    actual: { kind: 'number', value: 3 },
  },
};
const CANT: Partial<RuleResult> = {
  status: 'cantTest',
  cantTest: { cells: [{ cell: { sheet: 'S', address: 'C1' }, reasons: [{ type: 'unparsable' }] }] },
};
const ENTRIES: RuleEntry[] = [
  entry(1, 'B1', BROKEN),
  entry(2, 'C1', CANT),
  entry(3, 'D1', { status: 'holds' }),
  entry(4, 'D1', null),
];

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

function visibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  if (node.getAttribute('aria-hidden') === 'true' || node.classList.contains('vh') || node.classList.contains('view-switch-mark') || node.tagName === 'svg') return '';
  return Array.from(node.childNodes).map(visibleText).join('');
}

/** Every button and link under the document, with its accessible name as the testing library computes it. */
function controls(): { name: string; visible: string; element: Element }[] {
  const found: { name: string; visible: string; element: Element }[] = [];
  for (const role of ['button', 'link'] as const) {
    screen.queryAllByRole(role, {
      name: (name, element) => {
        found.push({ name, visible: visibleText(element), element });
        return true;
      },
    });
  }
  return found;
}

function expectLabelsInNames(): void {
  const all = controls();
  expect(all.length).toBeGreaterThan(0);
  for (const { name, visible, element } of all) {
    const shown = collapse(visible);
    if (shown === '') continue;
    expect(collapse(name), `name of ${element.outerHTML.slice(0, 120)}`).toContain(shown);
  }
}

describe('label in name (WCAG 2.5.3, 24.9)', () => {
  it('Overview: every button and link name contains its visible text', () => {
    const count = testableCount(MODEL, []);
    render(
      <Overview
        model={MODEL}
        findings={[]}
        entries={ENTRIES}
        counts={count}
        map={mapView(MODEL, [], ENTRIES, count)}
        macros={null}
        onSwitch={() => undefined}
        onDetail={() => undefined}
        onFix={() => undefined}
        onSeeFindings={() => undefined}
        onAddRule={() => undefined}
        onTryAnother={() => undefined}
        recheck={{ busy: false, problem: null, onOpen: () => undefined }}
      />,
    );
    expectLabelsInNames();
  });

  it('Findings: every button and link name contains its visible text, and "See why" is named "See why"', () => {
    render(
      <ResultsView
        model={MODEL}
        findings={[]}
        partialLoad={null}
        entries={ENTRIES}
        macros={null}
        recheck={{ busy: false, problem: null, onOpen: () => undefined }}
        onSwitch={() => undefined}
        onDetail={() => undefined}
        onFix={() => undefined}
        onAddRule={() => undefined}
      />,
    );
    expectLabelsInNames();
    expect(screen.getAllByRole('button', { name: 'See why' }).length).toBeGreaterThan(0);
  });

  it('Step 2: every button and link name contains its visible text, and the card button is named "Add another rule" once a rule exists', () => {
    render(
      <SayScreen
        model={MODEL}
        entries={[entry(1, 'B1', null)]}
        findings={[]}
        checking={false}
        macros={null}
        draft={null}
        onAdd={vi.fn()}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onCheck={vi.fn()}
        onFix={vi.fn()}
      />,
    );
    expectLabelsInNames();
    expect(screen.getAllByRole('button', { name: 'Add another rule' }).length).toBeGreaterThan(0);
  });
});
