import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_WORKBOOKS, type SampleId } from '../samples/manifest';
import { FetchSampleError, fetchSample } from './fetchSample';

function okResponse(bytes: ArrayBuffer): Response {
  return { ok: true, status: 200, arrayBuffer: () => Promise.resolve(bytes) } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchSample', () => {
  it('builds the URL from the manifest entry only and sets the options', async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const stub = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => Promise.resolve(okResponse(bytes)));
    vi.stubGlobal('fetch', stub);
    const controller = new AbortController();

    for (const sample of SAMPLE_WORKBOOKS) {
      stub.mockClear();
      const result = await fetchSample(sample.id, controller.signal);
      expect(result).toBe(bytes);
      expect(stub).toHaveBeenCalledTimes(1);
      const [url, init] = stub.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(import.meta.env.BASE_URL + 'samples/' + sample.fileName);
      expect(init).toEqual({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        mode: 'same-origin',
        signal: controller.signal,
      });
    }
  });

  it('passes the very signal it was given', async () => {
    const stub = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => Promise.resolve(okResponse(new ArrayBuffer(0))));
    vi.stubGlobal('fetch', stub);
    const controller = new AbortController();
    await fetchSample('commission-basic', controller.signal);
    const call = stub.mock.calls[0] as [string, RequestInit];
    expect(call[1].signal).toBe(controller.signal);
  });

  it('fails on a 404 with fixed text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 404, statusText: 'MARKER_TEXT' } as unknown as Response)),
    );
    const error = await fetchSample('findings-tour', new AbortController().signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FetchSampleError);
    expect(JSON.stringify({ message: (error as Error).message })).not.toContain('MARKER_TEXT');
    expect((error as Error).message).toBe('The sample request was not a success.');
  });

  it('fails when the network fails', async () => {
    const failure = new TypeError('network down');
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(failure)));
    await expect(fetchSample('commission-basic', new AbortController().signal)).rejects.toBe(failure);
  });

  it('rejects an id that is not in the manifest without calling fetch', async () => {
    const stub = vi.fn();
    vi.stubGlobal('fetch', stub);
    await expect(fetchSample('../secret' as SampleId, new AbortController().signal)).rejects.toBeInstanceOf(
      FetchSampleError,
    );
    expect(stub).not.toHaveBeenCalled();
  });
});
