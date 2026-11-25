import { describe, expect, it } from 'vitest';
import { declaredShape, isComputedRange } from './declaredShape';

describe('PR #29 review round 2, blocking 4 (isComputedRange)', () => {
  it.each([
    '1*Data!A1:A3',
    'Data!A1:A3*1',
    "1*'My Data'!A1:A3",
    "'My Data'!A1:A3*1",
    '2+Data!A1:A3',
    '-Data!A1:A3',
    'A1:A3*1',
  ])('%s is computed', (text) => {
    expect(isComputedRange(text)).toBe(true);
  });

  it.each(['Data!A1:A3', "'My Data'!$A$1:$A$3", 'A:C', '2:5', 'A1', 'Data!A1', 'Bands', 'Data!Bands'])(
    '%s is a plain reference or one name',
    (text) => {
      expect(isComputedRange(text)).toBe(false);
    },
  );

  it('arithmetic before a qualifier gives no declared shape', () => {
    expect(declaredShape('1*Data!A:C')).toBeUndefined();
    expect(declaredShape('Data!A:C')).toEqual({ rows: 1048576, columns: 3 });
  });
});
