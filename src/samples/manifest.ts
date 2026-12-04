// The only source of sample paths. A sample is chosen by id, never by free text.
// The credit for the public plan the two commission sheets follow. It is kept here and in
// README.md, and is not shown on a sample card (K1).
const SOURCE_PLAN_NOTE =
  'Built on a public commission plan (Exhibit 10.7, "2008 Sales Commission Plan", document type EX-10.7, ' +
  'filed 2008-05-09 with a Form 10-Q, accession number 0001193125-08-109389, read 2026-11-13 from sec.gov). ' +
  "Not a real user's sheet.";

export const SOURCE_NOTES: Readonly<Record<string, string>> = {
  'commission-ai-built': SOURCE_PLAN_NOTE,
  'commission-correct': SOURCE_PLAN_NOTE,
};

export const SAMPLE_WORKBOOKS = [
  {
    id: 'commission-basic',
    label: 'Commission plan',
    fileName: 'commission-basic.xlsx',
    description: 'Invented test material: a small commission sheet with a rate table.',
  },
  {
    id: 'findings-tour',
    label: 'Findings tour',
    fileName: 'findings-tour.xlsx',
    description: 'Invented test material: a workbook that shows each kind of Finding.',
  },
  {
    id: 'commission-ai-built',
    label: 'AI-built commission sheet',
    fileName: 'commission-ai-built.xlsx',
    description: 'Invented test material: a commission sheet as an AI assistant built it.',
  },
  {
    id: 'commission-correct',
    label: 'Correct commission sheet',
    fileName: 'commission-correct.xlsx',
    description: 'Invented test material: the same commission sheet with reversals deducted.',
  },
  {
    id: 'planted-more-sales-less-pay',
    label: 'Planted mistake: more sales, less pay',
    fileName: 'planted-more-sales-less-pay.xlsx',
    description:
      'Invented test material: a three-tier commission statement with a planted mistake in the top tier.',
  },
  {
    id: 'planted-clean',
    label: 'Planted pair: clean copy',
    fileName: 'planted-clean.xlsx',
    description: 'Invented test material: the same three-tier commission statement without the planted mistake.',
  },
] as const;

export type SampleId = (typeof SAMPLE_WORKBOOKS)[number]['id'];

/** The sample the Run_Sample_Button opens (spec 3, Requirement 2). */
export const HERO_SAMPLE_ID: SampleId = 'commission-ai-built';
