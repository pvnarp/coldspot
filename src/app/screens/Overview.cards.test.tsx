// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { mapView } from '../../rules/view/mapTiles';
import { testableCount } from '../../rules/view/testableCount';
import { FileLine, FileNameContext } from '../parts/FileLine';
import { Overview } from './Overview';

// Cold Read gap pass (task 16.3, gaps 1 and 4): the Overview stacks a first card (heading, file line,
// summary), the View_Switch outside both cards, and a second card. Limit: jsdom, structure only.

afterEach(cleanup);

const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [{ name: 'S', visibility: 'visible', cells: [fx('B1')] }],
  names: [],
  externalLinks: [],
};

function renderOverview(name: string | null): void {
  const counts = testableCount(MODEL, []);
  render(
    <FileNameContext.Provider value={name}>
      <Overview
        model={MODEL}
        findings={[]}
        entries={[]}
        counts={counts}
        map={mapView(MODEL, [], [], counts)}
        macros={null}
        onSwitch={() => undefined}
        onDetail={() => undefined}
        onFix={() => undefined}
        onSeeFindings={() => undefined}
        onAddRule={() => undefined}
        onTryAnother={() => undefined}
        recheck={{ busy: false, problem: null, onOpen: () => undefined }}
      />
    </FileNameContext.Provider>,
  );
}

describe('the Overview cards', () => {
  it('puts the heading and the file line in the first card, the View_Switch outside, the map in the second', () => {
    renderOverview('sheet.xlsx');
    const root = document.querySelector('.screen-overview');
    expect(root).not.toBeNull();
    const kids = Array.from(root?.children ?? []);
    expect(kids.map((k) => k.className)).toEqual([
      'screen-card screen-card-lead',
      'view-switch vswitch',
      'screen-card screen-card-body',
      'recheck-row redrop',
    ]);
    expect(kids[0]?.contains(screen.getByRole('heading', { level: 1 }))).toBe(true);
    const line = document.querySelector('.workbook-name');
    expect(line?.textContent).toBe('sheet.xlsx');
    expect(kids[0]?.contains(line ?? null)).toBe(true);
    expect(kids[2]?.querySelector('.map')).not.toBeNull();
    expect(kids[2]?.querySelector('.f-head h2')?.textContent).toBe('Workbook overview');
  });

  it('draws no file line without a name', () => {
    renderOverview(null);
    expect(document.querySelector('.workbook-name')).toBeNull();
  });

  // Task 23.11 (was 10.12 on the old map): a hidden sheet's chip says so, a visible one's does not.
  it('labels a hidden sheet "(hidden)" in the sheet chips and no other sheet', () => {
    const model: WorkbookModel = {
      ...MODEL,
      sheets: [
        { name: 'S', visibility: 'visible', cells: [fx('B1')] },
        { name: 'Old', visibility: 'hidden', cells: [fx('B1')] },
      ],
    };
    const counts = testableCount(model, []);
    render(
      <Overview
        model={model}
        findings={[]}
        entries={[]}
        counts={counts}
        map={mapView(model, [], [], counts)}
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
    const chips = [...document.querySelectorAll('.sheets button')].map((b) => b.textContent);
    expect(chips).toEqual(['S', 'Old (hidden)']);
  });
});

describe('FileLine', () => {
  it('draws nothing without a provider', () => {
    const { container } = render(<FileLine />);
    expect(container.textContent).toBe('');
  });
});
