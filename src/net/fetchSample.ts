import { SAMPLE_WORKBOOKS, type SampleId } from '../samples/manifest';

// Thrown when the response is not a success, including a missing bundled file.
// The message is fixed text: it never carries the URL, the status text or any
// text from the response.
export class FetchSampleError extends Error {
  constructor() {
    super('The sample request was not a success.');
    this.name = 'FetchSampleError';
  }
}

// The only module that may call fetch. The URL comes from a manifest entry
// only, so no workbook data can reach it. A network error or an abort from the
// signal rejects with the error fetch raised; the caller (boundedBytes) maps
// every rejection to a step result and never copies its text.
export async function fetchSample(id: SampleId, signal: AbortSignal): Promise<ArrayBuffer> {
  const entry = SAMPLE_WORKBOOKS.find((sample) => sample.id === id);
  if (entry === undefined) {
    throw new FetchSampleError();
  }
  const response = await fetch(import.meta.env.BASE_URL + 'samples/' + entry.fileName, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    mode: 'same-origin',
    signal,
  });
  if (!response.ok) {
    throw new FetchSampleError();
  }
  return response.arrayBuffer();
}
