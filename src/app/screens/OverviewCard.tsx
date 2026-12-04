// The Workbook overview card as the mock's `overviewCard` (spec cold-read-design, Requirement 32).
// Header: the h2 and the sheet pills. Body: `.mapgrid` with the map and its legend in one column and the
// cover rows and the coverage line in the other. One card for the Overview and the All clear state.
// The pill and the pointed-at rule are the only state; pointing at or focusing a rule row marks its
// cells on the map.

import { useState } from 'react';
import { groupThousands } from '../../rules/number/plain';
import { sheetKey } from '../../rules/cellIndex';
import type { RuleId } from '../../rules/types';
import { coverCellsLine, coverTitle, sheetDot, type CoverRule } from '../../rules/view/coverRules';
import type { MapView } from '../../rules/view/mapTiles';
import type { TestableCount } from '../../rules/view/testableCount';
import { MapKey } from '../parts/MapKey';
import { WorkbookMap } from './WorkbookMap';

export interface OverviewCardProps {
  map: MapView;
  counts: TestableCount;
  rules: readonly CoverRule[];
  allClear: boolean;
  onOpen(id: RuleId): void;
  onFix(id: RuleId): void;
  /** Placed under the cover rows: the honesty line and the Heat_Button. */
  children?: React.ReactNode;
}

function firstSheetOf(map: MapView, rules: readonly CoverRule[]): number {
  const order = [...rules.filter((r) => r.status === 'broken'), ...rules];
  for (const rule of order) {
    const at = rule.watches[0];
    if (at === undefined) continue;
    const i = map.sheets.findIndex((s) => sheetKey(s.name) === sheetKey(at.sheet) && s.cols > 0);
    if (i >= 0) return i;
  }
  const withCells = map.sheets.findIndex((s) => s.cols > 0);
  return withCells >= 0 ? withCells : 0;
}

export function OverviewCard({ map, counts, rules, allClear, onOpen, onFix, children }: OverviewCardProps): React.JSX.Element {
  const [chosen, setChosen] = useState<number | null>(null);
  const [active, setActive] = useState<RuleId | null>(null);
  const current = chosen !== null && map.sheets[chosen] !== undefined ? chosen : firstSheetOf(map, rules);
  const sheet = map.sheets[current];

  const watched = new Set<string>();
  if (sheet !== undefined) {
    for (const rule of rules) {
      for (const w of rule.watches) if (sheetKey(w.sheet) === sheetKey(sheet.name)) watched.add(w.address);
    }
  }
  const formulaCells = counts.sheets[current]?.pair.n ?? 0;

  const press = (rule: CoverRule): void => {
    if (rule.status === 'broken') onOpen(rule.id);
    else if (rule.status === 'fix') onFix(rule.id);
    else {
      const at = rule.watches[0];
      const i = at === undefined ? -1 : map.sheets.findIndex((s) => sheetKey(s.name) === sheetKey(at.sheet) && s.cols > 0);
      if (i >= 0) setChosen(i);
    }
  };

  return (
    <section className="screen-card screen-card-body" aria-label="Workbook overview">
      <div className="f-head">
        <h2 className="overview-card-title">Workbook overview</h2>
        <div className="sheets" role="group" aria-label="Sheet">
          {map.sheets.map((s, i) => (
            <button
              key={`${i}:${s.name}`}
              type="button"
              aria-pressed={i === current}
              disabled={s.cols === 0 && i !== current}
              onClick={() => setChosen(i)}
              data-workbook
            >
              <span className={`d ${sheetDot(s.name, rules)}`} aria-hidden="true" />
              {s.hidden ? `${s.name} (hidden)` : s.name}
            </button>
          ))}
        </div>
      </div>
      <div className="mapgrid">
        <div className="stack">
          {sheet === undefined ? null : (
            <WorkbookMap sheet={sheet} rules={rules} active={active} allClear={allClear} onOpen={onOpen} />
          )}
          <MapKey allClear={allClear} />
        </div>
        <div className="stack-lg">
          <ul className="cover" aria-label="Rules">
            {rules.map((rule) => (
              <li key={rule.id} className={rule.status}>
                <button
                  type="button"
                  onClick={() => press(rule)}
                  onMouseEnter={() => setActive(rule.id)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(rule.id)}
                  onBlur={() => setActive(null)}
                >
                  <span className="st" aria-hidden="true" />
                  <span className="rt">{coverTitle(rule)}</span>
                  <span className="rc" data-workbook>
                    {coverCellsLine(rule, sheet?.name ?? '')}
                  </span>
                </button>
                {rule.notes.map((note) => (
                  <p key={note} className="rc note" data-workbook>
                    {note}
                  </p>
                ))}
                {rule.status === 'fix' ? (
                  <button type="button" className="link-button" onClick={() => onFix(rule.id)}>
                    Fix this rule
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {sheet === undefined ? null : (
            <p className="covstat" data-workbook>
              {'Rules watch '}
              <b>{groupThousands(String(watched.size))}</b>
              {' of the '}
              <b>{groupThousands(String(formulaCells))}</b>
              {` formula ${formulaCells === 1 ? 'cell' : 'cells'} on ${sheet.name}. Point at a rule to see its cells.`}
            </p>
          )}
          {children}
        </div>
      </div>
    </section>
  );
}
