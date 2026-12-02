import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ChaseCancelled,
  describeChaseLinks,
  runChase,
  type ChaseProgress,
} from '../src/pipeline/chase.js';
import { chaseRunInfo } from '../src/project/chaseRun.js';
import { setMinRequestInterval } from '../src/retrieval/rateLimiter.js';
import type { AcademicSource, RankedSource, VerificationRecord } from '../src/types.js';

function verification(): VerificationRecord {
  return {
    identity: 'verified',
    matchCategory: 'exact',
    integrity: ['none_found'],
    linkStatus: 'no_url',
    completeness: { status: 'complete' },
    confidence: 1,
    provider: 'crossref',
    checkedAt: '2026-12-02T00:00:00.000Z',
    evidence: {},
  };
}

function work(id: string, title: string, cited = 0, doi = `10.9/${id.toLowerCase()}`) {
  return {
    id: `https://openalex.org/${id}`,
    doi: `https://doi.org/${doi}`,
    display_name: title,
    publication_year: 2020,
    authorships: [{ author: { display_name: `Author ${id}` } }],
    cited_by_count: cited,
  };
}

type Route = (url: URL) => unknown | number;

function fakeFetch(route: Route) {
  const calls: string[] = [];
  const fetchImpl = async (input: string) => {
    calls.push(input);
    const result = route(new URL(input));
    if (typeof result === 'number') {
      return new Response('{}', { status: result });
    }
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { calls, fetchImpl };
}

const verify = async (_source: AcademicSource) => verification();

beforeAll(() => {
  setMinRequestInterval(0);
});

afterAll(() => {
  setMinRequestInterval(1_000);
});

describe('runChase', () => {
  it('chases references and citations from OpenAlex and records how each source was found', async () => {
    const { fetchImpl } = fakeFetch((url) => {
      const path = url.pathname;
      const filter = url.searchParams.get('filter') ?? '';
      if (path === '/works/doi:10.1/seed-a') {
        return {
          ...work('WA', 'Seed A', 10, '10.1/seed-a'),
          referenced_works: ['https://openalex.org/W1', 'https://openalex.org/W2'],
        };
      }
      if (path === '/works/doi:10.1/seed-b') {
        return {
          ...work('WB', 'Seed B', 10, '10.1/seed-b'),
          referenced_works: ['https://openalex.org/W2', 'https://openalex.org/WA'],
        };
      }
      if (filter === 'openalex:W1|W2') {
        return { results: [work('W1', 'Only A cites this', 500), work('W2', 'Both seeds cite this', 5)] };
      }
      if (filter === 'openalex:W2|WA') {
        return {
          results: [work('W2', 'Both seeds cite this', 5), work('WA', 'Seed A', 10, '10.1/seed-a')],
        };
      }
      if (filter === 'cites:WA') {
        return { meta: { count: 1 }, results: [work('W3', 'Cites seed A', 1)] };
      }
      if (filter === 'cites:WB') return { meta: { count: 0 }, results: [] };
      return 404;
    });

    const result = await runChase(['10.1/seed-a', 'https://doi.org/10.1/SEED-B'], {
      directions: ['backward', 'forward'],
      limit: 10,
      fetchImpl,
      verify,
      openAlexBaseUrl: 'https://openalex.test',
    });

    const titles = result.sources.map((item) => item.source.title);
    // The source both seeds cite ranks first; the seeds themselves are not results.
    expect(titles[0]).toBe('Both seeds cite this');
    expect(titles).not.toContain('Seed A');
    expect(titles).toHaveLength(3);
    expect(result.seeds.map((seed) => seed.label)).toEqual(['WA (2020)', 'WB (2020)']);
    expect(result.seeds[0]!.backward).toEqual({ found: 2, provider: 'openalex' });
    expect(result.seeds[0]!.forward).toEqual({ found: 1, total: 1, provider: 'openalex' });

    const both = result.sources[0]!;
    expect(describeChaseLinks(result.links[both.source.id], result.seeds)).toBe(
      'cited by WA (2020); cited by WB (2020)',
    );
    const citing = result.sources.find((item) => item.source.title === 'Cites seed A')!;
    expect(describeChaseLinks(result.links[citing.source.id], result.seeds)).toBe(
      'cites WA (2020)',
    );
    expect(result.failures).toEqual([]);
    expect(result.payloads.length).toBeGreaterThanOrEqual(6);
  });

  it('falls back to Semantic Scholar when OpenAlex has no reference list or no seed', async () => {
    const { calls, fetchImpl } = fakeFetch((url) => {
      if (url.hostname === 'openalex.test') {
        if (url.pathname === '/works/doi:10.1/no-refs') {
          return { ...work('WN', 'No refs', 1, '10.1/no-refs'), referenced_works: [] };
        }
        if (url.searchParams.get('filter') === 'cites:WN') return { meta: { count: 0 }, results: [] };
        return 404;
      }
      if (url.pathname.endsWith('/paper/DOI:10.1%2Fno-refs/references')) {
        return {
          data: [
            {
              citedPaper: {
                title: 'A referenced book',
                authors: [{ name: 'Ada Lovelace' }],
                year: 1843,
              },
              contexts: ['as Lovelace argued'],
            },
          ],
        };
      }
      if (url.pathname.endsWith('/paper/DOI:10.1%2Funknown/citations')) {
        return {
          data: [
            {
              citingPaper: {
                title: 'A citing paper',
                externalIds: { DOI: '10.5/citing' },
                year: 2024,
              },
            },
          ],
        };
      }
      return 404;
    });

    const result = await runChase(['10.1/no-refs', '10.1/unknown'], {
      directions: ['backward', 'forward'],
      limit: 10,
      fetchImpl,
      verify,
      openAlexBaseUrl: 'https://openalex.test',
      s2BaseUrl: 'https://s2.test/graph/v1',
    });

    expect(result.seeds[0]!.backward).toEqual({ found: 1, provider: 'semantic_scholar' });
    expect(result.seeds[1]!.failures).toContain('not found in OpenAlex');
    expect(result.seeds[1]!.backward).toEqual({ found: 0, provider: null });
    expect(result.seeds[1]!.forward?.provider).toBe('semantic_scholar');
    expect(result.sources.map((item) => item.source.title).sort()).toEqual([
      'A citing paper',
      'A referenced book',
    ]);
    // A seed the providers do not know is reported on the seed, not as a
    // provider failure.
    expect(result.failures).toEqual([]);
    expect(calls.some((call) => call.includes('s2.test'))).toBe(true);
  });

  it('carries existing sources first, skips them in the results and verifies only what it keeps', async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.pathname === '/works/doi:10.1/seed') {
        return {
          ...work('WS', 'Seed', 1, '10.1/seed'),
          referenced_works: ['https://openalex.org/W1', 'https://openalex.org/W2', 'https://openalex.org/W3'],
        };
      }
      if (url.searchParams.get('filter') === 'openalex:W1|W2|W3') {
        return {
          results: [
            work('W1', 'Already in the project', 100, '10.9/known'),
            work('W2', 'New and well cited', 50),
            work('W3', 'New and rarely cited', 1),
          ],
        };
      }
      return 404;
    });
    const carried: RankedSource = {
      source: {
        id: 'doi:10.9/known',
        title: 'Already in the project',
        authors: ['Known'],
        year: 2020,
        doi: '10.9/known',
        sourceProvider: 'openalex',
      },
      verification: verification(),
      citability: 'citable',
      rrfScore: 0.1,
      rank: 4,
      selected: true,
      providers: [{ provider: 'openalex', rank: 4 }],
    };
    let verified = 0;

    const result = await runChase(['10.1/seed'], {
      directions: ['backward'],
      limit: 1,
      carry: [carried],
      fetchImpl,
      verify: async (source) => {
        verified += 1;
        return verify(source);
      },
      openAlexBaseUrl: 'https://openalex.test',
    });

    expect(result.sources.map((item) => [item.rank, item.source.title])).toEqual([
      [1, 'Already in the project'],
      [2, 'New and well cited'],
    ]);
    expect(result.carried).toBe(1);
    expect(result.notKept).toBe(1);
    expect(verified).toBe(1);
    // The carried source keeps its link, so the run shows the seed cites it.
    expect(result.links['doi:10.9/known']).toEqual([{ direction: 'backward', seed: '10.1/seed' }]);
  });

  it('reports progress per seed and per verified source, and stops when cancelled', async () => {
    const { fetchImpl } = fakeFetch((url) => {
      const match = url.pathname.match(/^\/works\/doi:10\.1\/(s\d)$/);
      if (match) {
        return { ...work(match[1]!.toUpperCase(), `Seed ${match[1]}`, 1, `10.1/${match[1]}`), referenced_works: ['https://openalex.org/W9'] };
      }
      if (url.searchParams.get('filter') === 'openalex:W9') return { results: [work('W9', 'Shared', 4)] };
      return 404;
    });
    const events: ChaseProgress[] = [];
    await runChase(['10.1/s1', '10.1/s2'], {
      directions: ['backward'],
      limit: 5,
      fetchImpl,
      verify,
      openAlexBaseUrl: 'https://openalex.test',
      onProgress: (event) => events.push(event),
    });
    expect(events.filter((event) => event.stage === 'seed')).toEqual([
      { stage: 'seed', done: 1, total: 2, label: 'S1 (2020)' },
      { stage: 'seed', done: 2, total: 2, label: 'S2 (2020)' },
    ]);
    expect(events.at(-1)).toEqual({ stage: 'verify', done: 1, total: 1 });

    const controller = new AbortController();
    await expect(
      runChase(['10.1/s1', '10.1/s2'], {
        directions: ['backward'],
        limit: 5,
        fetchImpl,
        verify,
        openAlexBaseUrl: 'https://openalex.test',
        signal: controller.signal,
        onProgress: (event) => {
          if (event.stage === 'seed') controller.abort();
        },
      }),
    ).rejects.toBeInstanceOf(ChaseCancelled);
  });
});

describe('chaseRunInfo', () => {
  it('describes how each source in a saved chase run was found', () => {
    const config = {
      polarity: 'chase',
      chase: {
        directions: ['backward', 'forward'],
        baseRun: 'run-1',
        carried: 2,
        seeds: [{ doi: '10.1/a', label: 'Smith (2020)', failures: [] }],
        links: {
          'doi:10.9/x': [{ direction: 'backward', seed: '10.1/a' }],
          'doi:10.9/y': [{ direction: 'forward', seed: '10.1/a' }],
        },
      },
    };
    const info = chaseRunInfo({ config_json: JSON.stringify(config) })!;
    expect(info.carried).toBe(2);
    expect(info.foundVia.get('doi:10.9/x')).toBe('cited by Smith (2020)');
    expect(info.foundVia.get('doi:10.9/y')).toBe('cites Smith (2020)');
    expect(chaseRunInfo({ config_json: '{"limit":5}' })).toBeNull();
  });
});
