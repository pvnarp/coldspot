import { describe, expect, it } from 'vitest';
import { buildSpec } from './templates';
import { splitSheetText } from './slotSheet';

// Requirement 34, criterion 24 (J6). Limit: text only; whether the sheet exists is judged later by
// validateBinding.

describe('splitSheetText', () => {
  it.each([
    ['B20', null, 'B20'],
    ['Tracker!B20', 'Tracker', 'B20'],
    ["'My sheet'!B20", 'My sheet', 'B20'],
    ["'It''s'!B2:B9", "It's", 'B2:B9'],
    ['Tracker!B2:B9', 'Tracker', 'B2:B9'],
    ['!B20', null, '!B20'],
    ["'unclosed!B20", null, "'unclosed!B20"],
    ["''!B20", null, "''!B20"],
    ['', null, ''],
  ])('reads %j', (text, sheet, rest) => {
    expect(splitSheetText(text)).toEqual({ sheet, rest });
  });
});

describe('buildSpec with sheet-qualified slot text', () => {
  const slots = {
    watched: 'Tracker!M21',
    'watched.sheet': 'Other',
    base: 'B19',
    'base.sheet': 'Other',
    refund: "'My sheet'!B20",
    'refund.sheet': 'Other',
    rebooking: 'B21',
    'rebooking.sheet': 'Other',
  };

  it('takes the sheet from the text, and the slot sheet for a bare address', () => {
    const spec = buildSpec('offsetting_pair', slots);
    if (spec.kind !== 'unchanged' || spec.pattern !== 'offsettingPair') throw new Error('wrong kind');
    expect(spec.watched).toEqual({ sheet: 'Tracker', address: 'M21' });
    expect(spec.base.cell).toEqual({ sheet: 'Other', address: 'B19' });
    expect(spec.refund).toEqual({ sheet: 'My sheet', address: 'B20' });
    expect(spec.rebooking).toEqual({ sheet: 'Other', address: 'B21' });
  });
});
