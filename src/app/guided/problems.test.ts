import { describe, expect, it } from 'vitest';
import { MACROS_MESSAGE } from '../../model/findings';
import { describeEngineFailure, describeImportRejection } from '../../model/rejections';
import type { EngineFailure, ImportRejection } from '../../model/rejections';
import {
  MACROS_SENTENCE,
  NO_FORMULAS_FIX,
  NO_FORMULAS_TEXT,
  macrosWarningText,
  problemFor,
} from './problems';

// Task 7.1 (Requirements 4.1, 4.2, 4.4, 4.5, 4.3). Pure function, no DOM.

const tooLarge: ImportRejection = { code: 'too_large', bytes: 12_000_000, limitBytes: 10485760 };

describe('problemFor (Requirement 4)', () => {
  it('too_large: spec 1 text and the fixed fix (criterion 1)', () => {
    expect(problemFor(tooLarge)).toEqual({
      text: describeImportRejection(tooLarge),
      fix: 'Save a smaller copy, or remove sheets you do not need, and open it again.',
    });
  });

  it('bad_extension and not_workbook: spec 1 text and the Wrong_Type fix (criterion 2)', () => {
    const bad: ImportRejection = { code: 'bad_extension', received: '.csv', accepted: ['.xlsx', '.xlsm'] };
    const not: ImportRejection = { code: 'not_workbook' };
    for (const rejection of [bad, not]) {
      expect(problemFor(rejection)).toEqual({
        text: describeImportRejection(rejection),
        fix: 'Save the sheet as an .xlsx file and open that file.',
      });
    }
  });

  it('no_formulas: the fixed sentence of criterion 4, text then fix', () => {
    const problem = problemFor('no_formulas');
    expect(`${problem.text} ${problem.fix}`).toBe(
      'This workbook has no formulas, so there is nothing to check. Coldspot tests formulas. Open a sheet that calculates something, or try the sample.',
    );
    expect(problem.text).toBe(NO_FORMULAS_TEXT);
    expect(problem.fix).toBe(NO_FORMULAS_FIX);
  });

  it('every other code: spec 1 text and one non-empty fixed fix (criterion 5)', () => {
    const others: ImportRejection[] = [
      { code: 'unreadable' },
      { code: 'password_protected' },
      { code: 'empty' },
      { code: 'multiple_files', count: 3 },
      { code: 'import_timeout', limitMs: 30000 },
      { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
      { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 },
      { code: 'fetch_failed', step: 'fetching the sample' },
    ];
    const fixes = new Set<string>();
    for (const rejection of others) {
      const problem = problemFor(rejection);
      expect(problem.text).toBe(describeImportRejection(rejection));
      expect(problem.fix.length).toBeGreaterThan(0);
      fixes.add(problem.fix);
    }
    expect(fixes.size).toBeGreaterThan(1);
  });

  it('an Engine_Failure: spec 1 text and a non-empty fix', () => {
    const failures: EngineFailure[] = [
      { kind: 'worker_error' },
      { kind: 'timeout', afterMs: 10000 },
      { kind: 'fault', code: 'run_exception' },
      { kind: 'unsupported_browser', missing: 'Web Workers' },
    ];
    for (const failure of failures) {
      const problem = problemFor(failure);
      expect(problem.text).toBe(describeEngineFailure(failure));
      expect(problem.fix.length).toBeGreaterThan(0);
    }
  });

  it('writes no em dash or en dash in any text', () => {
    const all = [
      problemFor('no_formulas'),
      problemFor({ code: 'unreadable' }),
      problemFor({ kind: 'worker_error' }),
    ];
    for (const problem of all) {
      expect(`${problem.text}${problem.fix}`).not.toMatch(/[\u2014\u2013]/);
    }
    expect(macrosWarningText(MACROS_MESSAGE)).not.toMatch(/[\u2014\u2013]/);
  });
});

describe('macrosWarningText (Requirement 4, criterion 3)', () => {
  it('is the spec 1 text unchanged and then the fixed sentence', () => {
    expect(MACROS_SENTENCE).toBe('Results cover the formulas only.');
    expect(macrosWarningText(MACROS_MESSAGE)).toBe(`${MACROS_MESSAGE} Results cover the formulas only.`);
  });
});
