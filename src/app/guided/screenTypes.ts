// Shared types of the guided page (spec 3, design "Shared types"). Pure types, no React.

export type Screen =
  | 'landing'
  | 'loading'
  | 'file_problem'
  | 'say'
  | 'fix'
  | 'checking'
  | 'overview'
  | 'findings'
  | 'detail'
  | 'all_clear';

/** File_Problem text and Suggested_Fix. */
export interface Problem {
  text: string;
  fix: string;
}

export type Verdict = 'broken' | 'holds' | 'cant_test' | 'needs_fix' | 'not_checked';

/**
 * The id of a Rule_Template. Task 7 creates the five templates and their ids; until then this is a
 * plain string so that `FixDraft` can name one. Task 7 narrows it to the union of those ids.
 */
export type TemplateId = string;
