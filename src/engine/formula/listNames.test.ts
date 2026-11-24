import { describe, expect, it } from 'vitest';
import { listNames, volatileMessage } from './listNames';

describe('listNames', () => {
  it('one name is the name', () => expect(listNames(['A'])).toBe('A'));
  it('two names read "A and B"', () => expect(listNames(['A', 'B'])).toBe('A and B'));
  it('three names read "A, B and C"', () => expect(listNames(['A', 'B', 'C'])).toBe('A, B and C'));
  it('four names read "A, B, C and D"', () =>
    expect(listNames(['A', 'B', 'C', 'D'])).toBe('A, B, C and D'));
});

describe('volatileMessage', () => {
  it('9.9 one function: "This cell uses NOW, which gives a different result each time, so it cannot be tested."', () => {
    expect(volatileMessage(['NOW'], null)).toBe(
      'This cell uses NOW, which gives a different result each time, so it cannot be tested.',
    );
  });
  it('9.9 two functions: "A and B" and "which give a different result each time"', () => {
    expect(volatileMessage(['NOW', 'RAND'], null)).toBe(
      'This cell uses NOW and RAND, which give a different result each time, so it cannot be tested.',
    );
  });
  it('9.9 three functions: "A, B and C" and "give"', () => {
    expect(volatileMessage(['NOW', 'RAND', 'TODAY'], null)).toBe(
      'This cell uses NOW, RAND and TODAY, which give a different result each time, so it cannot be tested.',
    );
  });
  it('9.11 one function: "This cell uses the name NAME, whose definition uses NOW, which gives a different result each time, so it cannot be tested."', () => {
    expect(volatileMessage(['NOW'], 'Stamp')).toBe(
      'This cell uses the name Stamp, whose definition uses NOW, which gives a different result each time, so it cannot be tested.',
    );
  });
  it('9.11 two functions use "give"', () => {
    expect(volatileMessage(['NOW', 'RAND'], 'Stamp')).toBe(
      'This cell uses the name Stamp, whose definition uses NOW and RAND, which give a different result each time, so it cannot be tested.',
    );
  });
});
