// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import App from '../src/App';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const state = {
  project: { name: 'demo', root: '/tmp/demo' },
  run: {
    id: 'run-1',
    query: 'retrieval',
    status: 'ok',
    startedAt: '2026-11-16T00:00:00.000Z',
    finishedAt: '2026-11-16T00:00:01.000Z',
  },
  runs: [
    {
      id: 'run-1',
      query: 'retrieval',
      status: 'ok',
      startedAt: '2026-11-16T00:00:00.000Z',
      finishedAt: '2026-11-16T00:00:01.000Z',
    },
  ],
  counts: {
    screening: {
      identified: 1,
      deduplicated: 1,
      screened: 1,
      included: 1,
      excluded: 0,
      maybe: 0,
      undecided: 0,
      filteredOut: 0,
    },
    evidence: {
      included: 1,
      extracted: 1,
      complete: 0,
      missing: 1,
      claims: 1,
    },
  },
  drafts: [],
  heldCount: 0,
};

const emptyState = {
  project: { name: 'demo', root: '/tmp/demo' },
  run: null,
  runs: [],
  counts: null,
  drafts: [],
  heldCount: 0,
};

const evidence = {
  run: {
    id: 'run-1',
    query: 'retrieval',
    status: 'ok',
    startedAt: '2026-11-16T00:00:00.000Z',
    finishedAt: '2026-11-16T00:00:01.000Z',
  },
  fields: ['finding', 'sample'],
  counts: { included: 1, extracted: 1, complete: 0, missing: 1 },
  rows: [
    {
      source: {
        id: 'doi:10.1/a',
        title: 'A study',
        authors: ['Ada Lovelace'],
        year: 2024,
        venue: 'Journal',
        doi: '10.1/a',
        url: null,
        abstract: 'Abstract',
        citability: 'citable',
        decision: 'include',
        relevance: 'core',
        reasonCode: null,
        reason: null,
        reviewer: 'ada',
        rank: 1,
        filterFlags: [],
      },
      values: { finding: 'Retrieval improves accuracy.' },
      quotes: { finding: 'The results show that retrieval improves accuracy.' },
      suggestions: {},
      decision: 'include',
      relevance: 'core',
      rank: 1,
    },
  ],
};

function mockFetch(
  stateOverride: typeof state | typeof emptyState = state,
): ReturnType<typeof vi.fn> {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/session') return json({ token: 'token-1', project: 'demo' });
    if (url.startsWith('/api/state')) return json(stateOverride);
    if (url.startsWith('/api/sources')) {
      return json({
        run: stateOverride.run,
        counts: stateOverride.counts?.screening ?? {},
        sources: [
          {
            id: 'doi:10.1/a',
            title: 'A study',
            authors: ['Ada Lovelace'],
            year: 2024,
            venue: 'Journal',
            doi: '10.1/a',
            abstract: 'Abstract',
            citability: 'citable',
            decision: 'include',
            relevance: 'core',
            reasonCode: null,
            reason: null,
            reviewer: 'ada',
            filterFlags: [],
            rank: 1,
          },
        ],
      });
    }
    if (url.startsWith('/api/evidence')) {
      if (init?.method === 'POST') return json({ ok: true });
      return json(evidence);
    }
    return json({});
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App shell', () => {
  it('renders the sidebar and navigation', async () => {
    vi.stubGlobal('fetch', mockFetch());

    render(<App />);

    expect(await screen.findByText('Winnow')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sources' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Evidence' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Drafts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Queue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'About' })).toBeInTheDocument();
  });

  it('shows the About panel without a completed run', async () => {
    vi.stubGlobal('fetch', mockFetch(emptyState));
    const user = userEvent.setup();

    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'About' }));

    expect(await screen.findByText('About Winnow')).toBeInTheDocument();
    expect(screen.getByText(/local-first literature search/)).toBeInTheDocument();
    expect(screen.getByText(/There is no telemetry/)).toBeInTheDocument();
  });

  it('edits confirmed evidence and posts the update', async () => {
    const fetchMock = mockFetch();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Evidence' }));

    const edit = await screen.findByRole('button', { name: 'Edit' });
    await user.click(edit);

    const finding = await screen.findByLabelText('finding value');
    await user.clear(finding);
    await user.type(finding, 'Retrieval improves accuracy in a controlled study.');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url) === '/api/evidence' &&
          (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(post).toBeTruthy();
      const body = JSON.parse(String((post![1] as RequestInit).body));
      expect(body.field).toBe('finding');
      expect(body.value).toBe(
        'Retrieval improves accuracy in a controlled study.',
      );
      expect(body.sourceId).toBe('doi:10.1/a');
    });
  });
});

describe('Citation searching and attestation', () => {
  function sourcesFetch(sources: unknown[], extra: Record<string, unknown> = {}) {
    return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/session') return json({ token: 'token-1', project: 'demo' });
      if (url.startsWith('/api/state')) return json(state);
      if (url.startsWith('/api/sources')) {
        return json({ run: state.run, counts: state.counts.screening, sources, ...extra });
      }
      if (url === '/api/chase' && init?.method === 'POST') {
        const lines = [
          { type: 'progress', stage: 'start', seeds: 1, directions: ['backward', 'forward'], elapsedMs: 0 },
          { type: 'done', runId: 'run-2', kept: 3, carried: 1, notKept: 0, seeds: [], failures: [], elapsedMs: 900 },
        ];
        return new Response(lines.map((line) => JSON.stringify(line)).join('\n') + '\n', {
          headers: { 'content-type': 'application/x-ndjson' },
        });
      }
      if (url === '/api/attest') return json({ ok: true });
      return json({});
    });
  }

  const grey = {
    id: 'title:report',
    title: 'An agency report',
    authors: ['Grace Hopper'],
    year: 2019,
    venue: null,
    doi: null,
    url: 'https://agency.example/report',
    abstract: 'Snippet',
    citability: 'not_citable',
    decision: null,
    relevance: null,
    reasonCode: null,
    reason: null,
    reviewer: null,
    filterFlags: [],
    rank: 2,
    foundVia: 'cited by Lovelace (2024)',
    attestable: true,
    attestation: null,
  };

  it('chases from the included sources and offers the new run', async () => {
    const fetchMock = sourcesFetch([grey], { seedable: 1 });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Chase citations' }));

    expect(await screen.findByText(/Found 3 new sources/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open the new run to screen it' })).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([url]) => String(url) === '/api/chase');
    expect(JSON.parse(String(post![1]!.body))).toMatchObject({
      runId: 'run-1',
      directions: ['backward', 'forward'],
      limit: 50,
    });
    expect(screen.getByText('Found via: cited by Lovelace (2024)')).toBeInTheDocument();
  });

  it('asks what was checked before attesting a source', async () => {
    const fetchMock = sourcesFetch([grey], { seedable: 0 });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<App />);
    expect(await screen.findByText(/Include sources first/)).toBeInTheDocument();
    await user.click(await screen.findByText('Vouch for this source'));
    await user.click(screen.getByRole('button', { name: 'Attest' }));
    expect(await screen.findByText(/Say what you checked/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('What you checked'), 'Read the full report');
    await user.type(screen.getByLabelText('Text you read (optional)'), 'Errors fell by a third.');
    await user.click(screen.getByRole('button', { name: 'Attest' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([url]) => String(url) === '/api/attest');
      expect(JSON.parse(String(post![1]!.body))).toMatchObject({
        sourceId: 'title:report',
        note: 'Read the full report',
        text: 'Errors fell by a third.',
        withdraw: false,
      });
    });
  });
});

