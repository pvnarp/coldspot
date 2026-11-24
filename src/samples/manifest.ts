// The only source of sample paths. A sample is chosen by id, never by free text.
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
] as const;

export type SampleId = (typeof SAMPLE_WORKBOOKS)[number]['id'];
