// Task 16.8 (Requirement 11, criterion 12; Requirement 13, criteria 17 and 18): the Finding_Detail
// built on the real sample sheets. The files in `public/samples/` go through the importer and the
// in-process engine port, `checkRule` runs the bundled rule, and `detailView` and `mapView` print
// what the Screen prints. The figures are the owner's and were not reproduced before this test.
//
// Not asserted: a tile count of the map (Requirement 13, criterion 17 leaves it out).
// Limits: the in-process fake worker over the real formula engine, not a browser's Worker; number
// formats are `noNumberFormats`, as the App passes them; jsdom and the painted ghost are not involved.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importWorkbook } from '../../import/importWorkbook';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { SAMPLE_WORKBOOKS, type SampleId } from '../../samples/manifest';
import { createInProcessEnginePort, type InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { validateBinding } from '../binding/validate';
import { BUNDLED_RULES } from '../bundled/bundledRules';
import { buildCellIndex } from '../cellIndex';
import { checkRule } from '../check/checkRule';
import type { CheckDeps } from '../check/context';
import { noNumberFormats } from '../number/source';
import { defaultCheckConfig } from '../types';
import type { ResolvedBinding, Rule, RuleResult } from '../types';
import { detailView } from './detailView';
import type { DetailView } from './detailView';
import { mapView } from './mapTiles';
import { testableCount } from './testableCount';

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

interface Loaded {
  model: WorkbookModel;
  findings: Finding[];
  made: InProcessEnginePort;
  rule: Rule;
  result: RuleResult;
  binding: ResolvedBinding | undefined;
}

const loaded = new Map<SampleId, Loaded>();

function fileOf(id: SampleId): string {
  const entry = SAMPLE_WORKBOOKS.find((s) => s.id === id);
  if (entry === undefined) throw new Error(`no manifest entry for ${id}`);
  return entry.fileName;
}

function get(id: SampleId): Loaded {
  const found = loaded.get(id);
  if (found === undefined) throw new Error(`${id} was not loaded`);
  return found;
}

function detailOf(id: SampleId): DetailView {
  const l = get(id);
  const view = detailView(l.rule, l.result, l.binding, noNumberFormats);
  if (view === null) throw new Error(`${id}: no detail view`);
  return view;
}

beforeAll(async () => {
  for (const [i, entry] of BUNDLED_RULES.entries()) {
    if (entry.expectedStatus !== 'broken') continue;
    const fileName = fileOf(entry.sampleId);
    const imported = importWorkbook(new Uint8Array(readFileSync(resolve(root, 'public/samples', fileName))), fileName);
    if (!imported.ok) throw new Error(`${fileName} did not import`);
    const made = await createInProcessEnginePort(imported.model, { notices: imported.notices });
    const rule: Rule = { id: i + 1, revision: 1, spec: entry.spec };
    const index = buildCellIndex(imported.model);
    const deps: CheckDeps = {
      port: made.port,
      index,
      config: defaultCheckConfig,
      clock: (): number => 0,
      yieldToPage: (): Promise<void> => Promise.resolve(),
      untilNotLoading: (): Promise<void> => Promise.resolve(),
      isLoading: (): boolean => false,
      isCurrent: (): boolean => true,
      isCheckCurrent: (): boolean => true,
      report: (): void => undefined,
      checkId: 1,
    };
    const result = await checkRule(deps, rule);
    if (typeof result === 'string') throw new Error(`${entry.sampleId}: the check gave ${result}`);
    const validated = validateBinding(entry.spec, index);
    loaded.set(entry.sampleId, {
      model: imported.model,
      findings: imported.notices,
      made,
      rule,
      result,
      binding: validated.ok ? validated.binding : undefined,
    });
  }
});

afterAll(() => {
  for (const { made } of loaded.values()) made.close();
});

describe('the Hero_Sample, commission-ai-built (Requirement 11.12, 13.17)', () => {
  it('writes the two refund names and the figures as Money_Numbers, and Off by to the cent', () => {
    const v = detailOf('commission-ai-built');
    expect(v.expectedLabel).toBe('pay before the refund');
    expect(v.expected).toBe('$6,701.93');
    expect(v.actualLabel).toBe('pay after the refund and rebooking');
    expect(v.actual).toBe('$10,052.89');
    expect(v.offBy).toBe('$3,350.96');
    expect(v.brokenAt).toBe('Broken at Tracker!M21');
  });

  it('lists the three inputs in the detail and in the after side of the Compare_Row', () => {
    const v = detailOf('commission-ai-built');
    const wanted = [
      { label: 'Tracker!B19', value: '$10,000,000.00' },
      { label: 'Tracker!B20', value: '-$5,000,000.00' },
      { label: 'Tracker!B21', value: '$5,000,000.00' },
    ];
    expect(v.compare.after.rows).toEqual(wanted);
    for (const line of wanted) expect(v.inputs.some((text) => text.includes(line.label) && text.includes(line.value))).toBe(true);
  });

  it('puts the Base_Cell at X and the other two at 0 on the before side', () => {
    const v = detailOf('commission-ai-built');
    expect(v.compare.before.rows).toEqual([
      { label: 'Tracker!B19', value: '$10,000,000.00' },
      { label: 'Tracker!B20', value: '$0.00' },
      { label: 'Tracker!B21', value: '$0.00' },
    ]);
  });

  it('has one Ghost_Marker on the Tracker map, on Tracker!M21', () => {
    const l = get('commission-ai-built');
    const counts = testableCount(l.model, l.findings);
    const map = mapView(l.model, l.findings, [{ rule: l.rule, result: l.result }], counts);
    expect(map.broken.map((b) => b.label)).toEqual(['Tracker!M21']);
    const tracker = map.sheets.find((s) => s.name === 'Tracker');
    expect(tracker?.tiles.filter((t) => t.cls === 'broken')).toHaveLength(1);
    expect(tracker?.tiles.find((t) => t.cls === 'broken')?.label).toBe('Tracker!M21');
    expect(map.sheets.flatMap((s) => s.tiles).filter((t) => t.cls === 'broken')).toHaveLength(1);
  });
});

describe('the planted pair, planted-more-sales-less-pay (Requirement 13.18)', () => {
  it('shows "not below 9,000.00", 0.12 and Off by 8,999.88', () => {
    const v = detailOf('planted-more-sales-less-pay');
    expect(v.expected).toBe('not below 9,000.00');
    expect(v.actual).toBe('0.12');
    expect(v.offBy).toBe('8,999.88');
  });

  it('writes the Breaking_Input as "raised to 100,001.00 (from 100,000.00)"', () => {
    const v = detailOf('planted-more-sales-less-pay');
    expect(v.inputs.some((line) => line.includes('raised to 100,001.00 (from 100,000.00)'))).toBe(true);
  });
});
