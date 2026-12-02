import { describe, expect, it } from 'vitest';
import { TEMPLATES, buildSpec, isTemplateId, slotsFromSpec, sentenceWords, templateOf } from './templates';
import type { TemplateId } from './templates';

// Task 9.1. Limit: pure unit tests of the template table and the spec builder, from literal text.
// The builder cases re-cover the "fields by kind" and probe cases of `RuleEditor.test.tsx`.

const IDS: TemplateId[] = ['offsetting_pair', 'direction', 'bounds', 'totals', 'resort'];

describe('the five templates', () => {
  it('has the five ids in the order of Requirement 6, criteria 2 and 3', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(IDS);
    expect(IDS.every(isTemplateId)).toBe(true);
    expect(isTemplateId('nope')).toBe(false);
  });

  it('writes each sentence with the words of spec 2 Requirement 2, criteria 2 to 6', () => {
    expect(sentenceWords(templateOf('offsetting_pair'))).toEqual([
      ' should stay the same when ',
      ' refunds an amount and ',
      ' rebooks the same amount, with ',
      ' as the base.',
    ]);
    expect(sentenceWords(templateOf('direction'))).toEqual([' should never go down when ', ' goes up.']);
    expect(sentenceWords(templateOf('bounds'))).toEqual([
      ' should stay between ',
      ' and ',
      ', inclusive, when ',
      ' change.',
    ]);
    expect(sentenceWords(templateOf('totals'))).toEqual([' should equal the sum of ', ' when ', ' change.']);
    expect(sentenceWords(templateOf('resort'))).toEqual([' should stay the same when the rows of ', ' are re-sorted.']);
  });

  it('gives each slot a role and an example placeholder', () => {
    const roles = TEMPLATES.flatMap((t) => t.parts.flatMap((p) => ('slot' in p ? [p.slot.role] : [])));
    expect(roles).toContain('Watched cell');
    expect(roles).toContain('Refund cell');
    expect(roles).toContain('Total cell');
    for (const t of TEMPLATES) {
      for (const p of t.parts) if ('slot' in p) expect(p.slot.placeholder.length).toBeGreaterThan(0);
    }
  });

  it('has the Probe_Range lines of Requirement 6, criterion 6', () => {
    expect(templateOf('offsetting_pair').probes.map((p) => p.id)).toEqual(['base', 'refund']);
    expect(templateOf('direction').probes.map((p) => p.id)).toEqual(['input']);
    expect(templateOf('bounds').probes.map((p) => p.id)).toEqual(['inputs']);
    expect(templateOf('totals').probes.map((p) => p.id)).toEqual(['inputs']);
    expect(templateOf('resort').probes).toEqual([]);
  });
});

const CELL = (id: string, address: string): Record<string, string> => ({ [id]: address, [`${id}.sheet`]: 'Sheet1' });
const PROBE = (id: string, min = '0', max = '9', step = '1'): Record<string, string> => ({
  [`${id}.min`]: min,
  [`${id}.max`]: max,
  [`${id}.step`]: step,
});

describe('buildSpec', () => {
  it('builds a direction spec with no money key', () => {
    const spec = buildSpec('direction', { ...CELL('watched', 'E12'), ...CELL('input', 'B2'), ...PROBE('input', '1', '5', '2') });
    expect(spec).toEqual({
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 1, max: 5, resolution: 2 } },
      watched: { sheet: 'Sheet1', address: 'E12' },
    });
    expect('money' in spec).toBe(false);
  });

  it('builds a resort spec with no money key', () => {
    const spec = buildSpec('resort', { ...CELL('watched', 'D2'), ...CELL('sortBlock', 'A2:C20') });
    expect(spec).toEqual({
      kind: 'unchanged',
      pattern: 'resort',
      watched: { sheet: 'Sheet1', address: 'D2' },
      sortBlock: { sheet: 'Sheet1', range: 'A2:C20' },
    });
    expect('money' in spec).toBe(false);
  });

  it('builds an offsetting spec with money true', () => {
    const spec = buildSpec('offsetting_pair', {
      ...CELL('watched', 'F2'),
      ...CELL('base', 'B2'),
      ...CELL('refund', 'C2'),
      ...CELL('rebooking', 'D2'),
      ...PROBE('base', '0', '100', '10'),
      ...PROBE('refund', '1', '5', '1'),
    });
    expect(spec).toEqual({
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: { sheet: 'Sheet1', address: 'F2' },
      base: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 0, max: 100, resolution: 10 } },
      refund: { sheet: 'Sheet1', address: 'C2' },
      rebooking: { sheet: 'Sheet1', address: 'D2' },
      refundAmount: { min: 1, max: 5, resolution: 1 },
      money: true,
    });
    expect(templateOf('offsetting_pair').money).toBe(true);
  });

  it('builds a bounds spec with no money key and numbers as numbers', () => {
    const spec = buildSpec('bounds', {
      ...CELL('watched', 'E2'),
      lower: '0',
      upper: '1,5',
      ...CELL('inputs', 'B2:B9'),
      ...PROBE('inputs', '0', '10', '1'),
    });
    expect(spec.kind).toBe('bounds');
    if (spec.kind !== 'bounds') return;
    expect(spec.lower).toBe(0);
    expect(Number.isNaN(spec.upper)).toBe(true);
    expect(spec.inputs).toEqual([
      { target: { sheet: 'Sheet1', range: 'B2:B9' }, probe: { min: 0, max: 10, resolution: 1 } },
    ]);
    expect('money' in spec).toBe(false);
    expect(templateOf('bounds').money).toBe(false);
  });

  it('builds a totals spec with no money key, and the template has none either', () => {
    const spec = buildSpec('totals', {
      ...CELL('total', 'B10'),
      ...CELL('rows', 'B2:B9'),
      ...CELL('inputs', 'C2:C9'),
      ...PROBE('inputs'),
    });
    expect(spec.kind).toBe('totals');
    expect('money' in spec).toBe(false);
    expect('money' in templateOf('totals')).toBe(false);
  });

  it('leaves the probe out when its three fields are blank, and gives NaN for a blank number', () => {
    const spec = buildSpec('direction', { ...CELL('watched', 'E12'), ...CELL('input', 'B2') });
    if (spec.kind !== 'direction') throw new Error('kind');
    expect('probe' in spec.input).toBe(false);
    const half = buildSpec('direction', { ...CELL('watched', 'E12'), ...CELL('input', 'B2'), 'input.min': '1' });
    if (half.kind !== 'direction') throw new Error('kind');
    expect(half.input.probe?.min).toBe(1);
    expect(Number.isNaN(half.input.probe?.max)).toBe(true);
  });

  it('passes cell text through as typed', () => {
    const spec = buildSpec('direction', { ...CELL('watched', ' e12 '), 'watched.sheet': 'My Sheet', ...CELL('input', 'B2') });
    if (spec.kind !== 'direction') throw new Error('kind');
    expect(spec.watched).toEqual({ sheet: 'My Sheet', address: ' e12 ' });
  });
});

describe('slotsFromSpec', () => {
  it('reads a built spec back into the same slots, for Change', () => {
    const slots = { ...CELL('watched', 'E12'), ...CELL('input', 'B2'), ...PROBE('input', '1', '5', '2') };
    const spec = buildSpec('direction', slots);
    expect(slotsFromSpec(spec)).toEqual({ templateId: 'direction', slots });
  });

  it('names the template of each spec kind', () => {
    const offset = buildSpec('offsetting_pair', { ...CELL('watched', 'F2') });
    const totals = buildSpec('totals', { ...CELL('total', 'B10') });
    expect(slotsFromSpec(offset).templateId).toBe('offsetting_pair');
    expect(slotsFromSpec(totals).templateId).toBe('totals');
    expect(slotsFromSpec(buildSpec('resort', {})).templateId).toBe('resort');
    expect(slotsFromSpec(buildSpec('bounds', {})).templateId).toBe('bounds');
  });
});
