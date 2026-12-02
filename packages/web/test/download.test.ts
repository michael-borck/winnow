// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiDownload, initSession } from '../src/api';

const url = URL as unknown as Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ token: 'token-1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );
  url.createObjectURL = vi.fn(() => 'blob:winnow');
  url.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete url.createObjectURL;
  delete url.revokeObjectURL;
});

function file(body: string, disposition?: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/octet-stream',
      ...(disposition ? { 'content-disposition': disposition } : {}),
    },
  });
}

describe('apiDownload', () => {
  it('saves the file under the name the server sends', async () => {
    await initSession();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValueOnce(
      file('PK', 'attachment; filename="winnow-sources-run-1.bib"'),
    );

    await apiDownload('/api/export?kind=sources&format=bibtex', 'fallback.bib');

    const [path, init] = vi.mocked(fetch).mock.calls.at(-1)!;
    expect(path).toBe('/api/export?kind=sources&format=bibtex');
    expect(
      (init?.headers as Record<string, string>)['x-winnow-token'],
    ).toBe('token-1');
    expect(click).toHaveBeenCalledTimes(1);
    const anchor = click.mock.instances[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('winnow-sources-run-1.bib');
    expect(anchor.href).toBe('blob:winnow');
    expect(url.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('uses the fallback name when the server sends none', async () => {
    await initSession();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValueOnce(file('a,b,c'));

    await apiDownload('/api/export?kind=evidence', 'winnow-evidence.csv');

    const anchor = click.mock.instances[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('winnow-evidence.csv');
  });

  it('throws the server error message', async () => {
    await initSession();
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'No completed run found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await expect(apiDownload('/api/export?kind=sources', 'x.bib')).rejects.toThrow(
      'No completed run found',
    );
  });
});
