// The only source of sample paths. A sample is chosen by id, never by free text.
export const SAMPLE_WORKBOOKS = [
  {
    id: 'commission-basic',
    label: 'Commission plan',
    fileName: 'commission-basic.xlsx',
    description: 'A small invented commission sheet.',
  },
  {
    id: 'findings-tour',
    label: 'Findings tour',
    fileName: 'findings-tour.xlsx',
    description: 'An invented workbook that shows each kind of Finding.',
  },
] as const;

export type SampleId = (typeof SAMPLE_WORKBOOKS)[number]['id'];
