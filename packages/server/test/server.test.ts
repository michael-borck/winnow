import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initProject } from '../../core/src/project/project.js';
import {
  createRun,
  finishRun,
  recordScreeningDecision,
  saveRunSources,
} from '../../core/src/project/db.js';
import { recordExtraction } from '../../core/src/extraction/extraction.js';
import type { RankedSource, VerificationRecord } from '../../core/src/types.js';

const serverPath = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const temporaryDirectories: string[] = [];

let child: ChildProcess | undefined;
let fakeOpenAlex: ReturnType<typeof createServer> | undefined;
let base = '';
let token = '';
let runId = '';
let emptyRunId = '';
const openAlexRequests: Array<{
  path: string;
  auth: string | undefined;
  mailto: string | null;
}> = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'winnow-server-'));
  temporaryDirectories.push(directory);
  return directory;
}

function verification(): VerificationRecord {
  return {
    identity: 'verified',
    matchCategory: 'exact',
    integrity: ['none_found'],
    linkStatus: 'no_url',
    completeness: { status: 'complete' },
    confidence: 1,
    provider: 'crossref',
    checkedAt: '2026-11-16T00:00:00.000Z',
    evidence: {},
  };
}

function source(id: string, title: string, rank: number): RankedSource {
  const doi = id.replace(/^doi:/, '');
  return {
    source: {
      id,
      title,
      authors: ['Lovelace, Ada'],
      year: 2024,
      venue: 'Journal of Testing',
      type: 'article',
      doi,
      url: `https://doi.org/${doi}`,
      abstract: 'The results show that retrieval improves accuracy.',
      sourceProvider: 'openalex',
    },
    verification: verification(),
    citability: 'citable',
    rrfScore: 1 / (60 + rank),
    rank,
    selected: true,
    providers: [{ provider: 'openalex', rank }],
  };
}

// Stands in for OpenAlex during citation searching: seed 10.1/a cites one
// report with no DOI, which the chase keeps and a reviewer can attest.
function startFakeOpenAlex(): Promise<string> {
  fakeOpenAlex = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    openAlexRequests.push({
      path: url.pathname,
      auth: req.headers.authorization,
      mailto: url.searchParams.get('mailto'),
    });
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/works/doi:10.1/a') {
      res.end(
        JSON.stringify({
          id: 'https://openalex.org/WA',
          doi: 'https://doi.org/10.1/a',
          display_name: 'A study of retrieval',
          publication_year: 2024,
          authorships: [{ author: { display_name: 'Ada Lovelace' } }],
          referenced_works: ['https://openalex.org/W1'],
          cited_by_count: 0,
        }),
      );
      return;
    }
    if (url.searchParams.get('filter') === 'openalex:W1') {
      res.end(
        JSON.stringify({
          results: [
            {
              id: 'https://openalex.org/W1',
              display_name: 'A grey report on retrieval',
              publication_year: 2019,
              authorships: [{ author: { display_name: 'Grace Hopper' } }],
              primary_location: { landing_page_url: 'https://agency.example/report' },
              cited_by_count: 3,
            },
          ],
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  return new Promise((resolve) =>
    fakeOpenAlex!.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(fakeOpenAlex!.address() as AddressInfo).port}`),
    ),
  );
}

function startServer(projectRoot: string, openAlexBase: string): Promise<number> {
  const processHandle = spawn(
    process.execPath,
    [serverPath, `--project=${projectRoot}`],
    {
      env: {
        ...process.env,
        WINNOW_PORT: '0',
        WINNOW_READY_JSON: '1',
        WINNOW_OPENALEX_BASE_URL: openAlexBase,
        WINNOW_S2_BASE_URL: `${openAlexBase}/s2`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child = processHandle;

  return new Promise<number>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      reject(new Error(`Server did not start: ${stderr}`));
    }, 10_000);

    processHandle.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const match = stdout.match(/WINNOW_READY (\{.*\})/);
      if (!match) return;
      clearTimeout(timer);
      try {
        const ready = JSON.parse(match[1]!) as { port: number };
        resolve(ready.port);
      } catch (error) {
        reject(error);
      }
    });

    processHandle.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    processHandle.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited with code ${code}: ${stderr}`));
    });
  });
}

async function stopServer(): Promise<void> {
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const handle = child!;
    const timer = setTimeout(() => {
      handle.kill('SIGKILL');
      resolve();
    }, 3_000);
    handle.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    handle.kill('SIGTERM');
  });
}

beforeAll(async () => {
  const parent = await temporaryDirectory();
  const project = await initProject('demo', parent);
  runId = 'run-server-test';
  createRun(project.db, { id: runId, query: 'testing', config: {} });
  saveRunSources(project.db, runId, 'testing', [
    source('doi:10.1/a', 'A study of retrieval', 1),
    source('doi:10.1/b', 'A study of synthesis', 2),
  ]);
  recordScreeningDecision(project.db, {
    runId,
    sourceId: 'doi:10.1/a',
    decision: 'include',
    relevance: 'core',
    reviewer: 'ada',
  });
  recordExtraction(project.db, {
    runId,
    sourceId: 'doi:10.1/a',
    field: 'finding',
    value: 'Retrieval improves accuracy.',
    quote: 'The results show that retrieval improves accuracy.',
    reviewer: 'ada',
  });
  finishRun(project.db, runId, {
    outputSha256: 'test',
    stages: { retrieve: 'ok' },
    componentHealth: { failed: false },
  });
  emptyRunId = 'run-server-empty';
  createRun(project.db, { id: emptyRunId, query: 'empty', config: {} });
  finishRun(project.db, emptyRunId, {
    outputSha256: 'empty',
    stages: { retrieve: 'ok' },
    componentHealth: { failed: false },
  });
  project.db.close();

  const port = await startServer(project.root, await startFakeOpenAlex());
  base = `http://127.0.0.1:${port}`;
  const response = await fetch(`${base}/api/session`);
  const session = (await response.json()) as { token: string };
  token = session.token;
});

afterAll(async () => {
  await stopServer();
  if (fakeOpenAlex) await new Promise<void>((resolve) => fakeOpenAlex!.close(() => resolve()));
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe('server trust boundary', () => {
  it('requires a token for state reads', async () => {
    const response = await fetch(`${base}/api/state`);
    expect(response.status).toBe(403);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('serves state with a token and no-store caching', async () => {
    const response = await fetch(`${base}/api/state`, {
      headers: { 'x-winnow-token': token },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects a cross-origin state change', async () => {
    const response = await fetch(`${base}/api/screen`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
        origin: 'http://evil.example',
      },
      body: JSON.stringify({ runId, sourceId: 'x', decision: 'include' }),
    });
    expect(response.status).toBe(403);
  });

  it('allows a same-origin state change to reach validation', async () => {
    const response = await fetch(`${base}/api/screen`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
        origin: base,
      },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(400);
  });

  it('requires consent for a remote model endpoint', async () => {
    const response = await fetch(`${base}/api/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
      },
      body: JSON.stringify({
        runId: emptyRunId,
        writer: 'model',
        model: 'qwen3:8b',
        baseUrl: 'https://llm.example.com/v1',
      }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain('consent');
  });

  it('runs a grey-literature search and saves the web source', async () => {
    const fakeSearxng = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          results: [
            {
              title: 'Grey literature guide',
              url: 'https://example.org/grey-guide',
              content: 'A practical guide.',
            },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) =>
      fakeSearxng.listen(0, '127.0.0.1', () => resolve()),
    );

    try {
      const port = (fakeSearxng.address() as AddressInfo).port;
      const response = await fetch(`${base}/api/search`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-winnow-token': token,
        },
        body: JSON.stringify({
          topic: 'grey literature',
          limit: 5,
          providers: ['web'],
          greyLiterature: true,
          searxngUrl: `http://127.0.0.1:${port}`,
          checkLinks: false,
        }),
      });
      expect(response.status).toBe(200);
      const result = (await response.json()) as {
        runId: string;
        selectedCount: number;
      };
      expect(result.selectedCount).toBeGreaterThan(0);

      const sourcesResponse = await fetch(
        `${base}/api/sources?run=${encodeURIComponent(result.runId)}`,
        { headers: { 'x-winnow-token': token } },
      );
      expect(sourcesResponse.status).toBe(200);
      const sources = (await sourcesResponse.json()) as {
        sources: Array<{
          title: string;
          type: string | null;
          sourceProvider: string | null;
          citability: string;
        }>;
      };
      const web = sources.sources.find(
        (source) => source.title === 'Grey literature guide',
      );
      expect(web).toBeTruthy();
      expect(web?.type).toBe('website');
      expect(web?.sourceProvider).toBe('web');
      expect(web?.citability).toBe('not_citable');
    } finally {
      await new Promise<void>((resolve) =>
        fakeSearxng.close(() => resolve()),
      );
    }
  });

  it('accepts a remote model endpoint with consent and reaches the evidence check', async () => {
    const response = await fetch(`${base}/api/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
      },
      body: JSON.stringify({
        runId: emptyRunId,
        writer: 'model',
        model: 'qwen3:8b',
        baseUrl: 'https://llm.example.com/v1',
        consent: true,
      }),
    });
    expect(response.status).toBe(409);
  });

  it('rejects non-http model URLs', async () => {
    const response = await fetch(`${base}/api/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
      },
      body: JSON.stringify({
        runId: emptyRunId,
        writer: 'model',
        model: 'qwen3:8b',
        baseUrl: 'file:///etc/passwd',
      }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain('http or https');
  });

  it('rejects CSL files with DTDs or entities', async () => {
    const response = await fetch(`${base}/api/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
      },
      body: JSON.stringify({
        runId,
        writer: 'template',
        csl: '<!DOCTYPE style [<!ENTITY x "y">]>',
      }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain('DTDs');
  });
});

describe('server project API', () => {
  it('lists sources and records a screening decision', async () => {
    const sourcesResponse = await fetch(`${base}/api/sources?run=${runId}`, {
      headers: { 'x-winnow-token': token },
    });
    expect(sourcesResponse.status).toBe(200);
    const sources = (await sourcesResponse.json()) as {
      sources: Array<{ id: string; decision: string | null }>;
    };
    expect(sources.sources).toHaveLength(2);

    const decision = await fetch(`${base}/api/screen`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
        origin: base,
      },
      body: JSON.stringify({
        runId,
        sourceId: 'doi:10.1/b',
        decision: 'exclude',
        reasonCode: 'off_topic',
        reviewer: 'web',
      }),
    });
    expect(decision.status).toBe(200);

    const after = await fetch(`${base}/api/sources?run=${runId}`, {
      headers: { 'x-winnow-token': token },
    });
    const updated = (await after.json()) as {
      sources: Array<{ id: string; decision: string | null }>;
    };
    expect(
      updated.sources.find((item) => item.id === 'doi:10.1/b')?.decision,
    ).toBe('exclude');
  });

  it('returns evidence and generates a template draft', async () => {
    const evidenceResponse = await fetch(
      `${base}/api/evidence?run=${runId}`,
      { headers: { 'x-winnow-token': token } },
    );
    expect(evidenceResponse.status).toBe(200);
    const evidence = (await evidenceResponse.json()) as {
      rows: Array<{ values: Record<string, string> }>;
    };
    expect(evidence.rows).toHaveLength(1);
    expect(evidence.rows[0]!.values.finding).toBe(
      'Retrieval improves accuracy.',
    );

    const review = await fetch(`${base}/api/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
        origin: base,
      },
      body: JSON.stringify({ runId, writer: 'template' }),
    });
    expect(review.status).toBe(200);
    const result = (await review.json()) as { draftId: string };
    expect(result.draftId).toBeTruthy();

    const draftResponse = await fetch(
      `${base}/api/drafts/${result.draftId}`,
      { headers: { 'x-winnow-token': token } },
    );
    expect(draftResponse.status).toBe(200);
    const draft = (await draftResponse.json()) as { markdown: string };
    expect(draft.markdown).toContain('#');

    const drafts = await fetch(`${base}/api/drafts?run=${runId}`, {
      headers: { 'x-winnow-token': token },
    });
    const list = (await drafts.json()) as { drafts: unknown[] };
    expect(list.drafts.length).toBeGreaterThan(0);
  });
});
describe('model draft progress', () => {
  it('streams progress events and ends with the saved draft', async () => {
    const draft = {
      title: 'Retrieval',
      sentences: [
        {
          text: 'Retrieval improved accuracy. {{cite:doi:10.1/a}}',
          type: 'evidence',
          section: 'Evidence',
          citations: ['doi:10.1/a'],
          quotes: [
            {
              sourceId: 'doi:10.1/a',
              quote: 'The results show that retrieval improves accuracy.',
            },
          ],
        },
      ],
    };
    const content = JSON.stringify(draft);
    const fakeModel = createServer((req, res) => {
      if (req.method !== 'POST') {
        res.statusCode = 404;
        res.end();
        return;
      }
      req.resume();
      res.setHeader('content-type', 'text/event-stream');
      const pieces = [content.slice(0, 40), content.slice(40)];
      let index = 0;
      const send = () => {
        if (index < pieces.length) {
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: pieces[index] } }] })}\n\n`,
          );
          index += 1;
          setTimeout(send, 450);
          return;
        }
        res.end('data: [DONE]\n\n');
      };
      send();
    });
    await new Promise<void>((resolve) =>
      fakeModel.listen(0, '127.0.0.1', () => resolve()),
    );

    try {
      const port = (fakeModel.address() as AddressInfo).port;
      const response = await fetch(`${base}/api/review`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/x-ndjson',
          'x-winnow-token': token,
        },
        body: JSON.stringify({
          runId,
          writer: 'model',
          model: 'mock',
          baseUrl: `http://127.0.0.1:${port}/v1`,
        }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('application/x-ndjson');
      const events = (await response.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(events[0]).toMatchObject({ type: 'progress', phase: 'waiting', claims: 1 });
      expect(events.some((item) => item.phase === 'writing')).toBe(true);
      const last = events.at(-1)!;
      expect(last.type).toBe('done');
      expect(last.kept).toBe(1);
      expect(typeof last.draftId).toBe('string');
    } finally {
      await new Promise<void>((resolve) => fakeModel.close(() => resolve()));
    }
  });

  it('reports a model failure as the last event', async () => {
    const fakeModel = createServer((req, res) => {
      req.resume();
      res.statusCode = req.method === 'POST' ? 500 : 404;
      res.end('boom');
    });
    await new Promise<void>((resolve) =>
      fakeModel.listen(0, '127.0.0.1', () => resolve()),
    );
    try {
      const port = (fakeModel.address() as AddressInfo).port;
      const response = await fetch(`${base}/api/review`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/x-ndjson',
          'x-winnow-token': token,
        },
        body: JSON.stringify({
          runId,
          writer: 'model',
          model: 'mock',
          baseUrl: `http://127.0.0.1:${port}/v1`,
        }),
      });
      const events = (await response.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(events.at(-1)).toMatchObject({ type: 'error', status: 502 });
      expect(String(events.at(-1)!.error)).toContain('HTTP 500');
    } finally {
      await new Promise<void>((resolve) => fakeModel.close(() => resolve()));
    }
  });
});

describe('citation searching and attestation', () => {
  const post = (path: string, body: unknown, accept = 'application/json') =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept,
        'x-winnow-token': token,
      },
      body: JSON.stringify(body),
    });
  const sources = async (run: string) =>
    (await (
      await fetch(`${base}/api/sources?run=${run}`, { headers: { 'x-winnow-token': token } })
    ).json()) as {
      chase: { seeds: Array<{ label: string }>; carried: number } | null;
      seedable: number;
      sources: Array<{
        id: string;
        title: string;
        citability: string;
        foundVia: string | null;
        attestable: boolean;
        attestation: { reviewer: string; note: string; hasText: boolean } | null;
        abstract: string | null;
      }>;
    };

  it('chases from the included sources, streams progress and saves a run', async () => {
    const before = await sources(runId);
    expect(before.seedable).toBe(1);
    expect(before.chase).toBeNull();

    const response = await post(
      '/api/chase',
      { runId, directions: ['backward'], limit: 10 },
      'application/x-ndjson',
    );
    expect(response.headers.get('content-type')).toContain('application/x-ndjson');
    const events = (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events[0]).toMatchObject({ type: 'progress', stage: 'start', seeds: 1 });
    expect(events.some((item) => item.stage === 'seed' && item.label === 'Lovelace (2024)')).toBe(true);
    const done = events.at(-1)!;
    expect(done).toMatchObject({ type: 'done', kept: 1, carried: 1 });

    const chased = await sources(String(done.runId));
    expect(chased.chase?.seeds.map((seed) => seed.label)).toEqual(['Lovelace (2024)']);
    expect(chased.chase?.carried).toBe(1);
    const report = chased.sources.find((item) => item.title === 'A grey report on retrieval')!;
    expect(report.foundVia).toBe('cited by Lovelace (2024)');
    expect(report.citability).toBe('not_citable');
    expect(report.attestable).toBe(true);
    // The carried source has a verified DOI, so there is nothing to attest.
    expect(chased.sources.find((item) => item.id === 'doi:10.1/a')?.attestable).toBe(false);
  });

  it('attests a source without a DOI and withdraws it', async () => {
    const state = (await (
      await fetch(`${base}/api/state`, { headers: { 'x-winnow-token': token } })
    ).json()) as { runs: Array<{ id: string; query: string }> };
    const chaseRun = state.runs.find((run) => run.query.startsWith('chase'))!;
    const report = (await sources(chaseRun.id)).sources.find(
      (item) => item.title === 'A grey report on retrieval',
    )!;

    const noNote = await post('/api/attest', { runId: chaseRun.id, sourceId: report.id });
    expect(noNote.status).toBe(400);
    const verified = await post('/api/attest', {
      sourceId: 'doi:10.1/a',
      note: 'Read it',
      reviewer: 'ada',
    });
    expect(verified.status).toBe(400);
    expect(((await verified.json()) as { error: string }).error).toContain('already verified');

    const attested = await post('/api/attest', {
      runId: chaseRun.id,
      sourceId: report.id,
      note: 'Read the report on the agency site',
      text: 'The agency found that retrieval reduced errors by a third.',
      reviewer: 'ada',
    });
    expect(attested.status).toBe(200);
    const after = (await sources(chaseRun.id)).sources.find((item) => item.id === report.id)!;
    expect(after.citability).toBe('citable_attested');
    expect(after.attestation).toMatchObject({ reviewer: 'ada', hasText: true });
    expect(after.abstract).toContain('reduced errors by a third');

    const withdrawn = await post('/api/attest', {
      sourceId: report.id,
      reviewer: 'ada',
      withdraw: true,
    });
    expect(withdrawn.status).toBe(200);
    const final = (await sources(chaseRun.id)).sources.find((item) => item.id === report.id)!;
    expect(final.citability).toBe('not_citable');
    expect(final.attestation).toBeNull();
  });
});

describe('exports', () => {
  const auth = () => ({ 'x-winnow-token': token });

  it('requires a token', async () => {
    const response = await fetch(`${base}/api/export?run=${runId}&kind=sources`);
    expect(response.status).toBe(403);
  });

  it('exports sources as BibTeX and CSL-JSON', async () => {
    const bib = await fetch(
      `${base}/api/export?run=${runId}&kind=sources&format=bibtex`,
      { headers: auth() },
    );
    expect(bib.status).toBe(200);
    expect(bib.headers.get('content-disposition')).toBe(
      `attachment; filename="winnow-sources-${runId}.bib"`,
    );
    expect(await bib.text()).toContain('@article{');

    const csl = await fetch(
      `${base}/api/export?run=${runId}&kind=sources&format=csl`,
      { headers: auth() },
    );
    expect(csl.status).toBe(200);
    expect(csl.headers.get('content-type')).toContain('application/json');
    const records = (await csl.json()) as Array<{ DOI?: string }>;
    expect(records.some((record) => record.DOI === '10.1/a')).toBe(true);
  });

  it('exports evidence as CSV and rejects a wrong format', async () => {
    const csv = await fetch(
      `${base}/api/export?run=${runId}&kind=evidence&format=csv`,
      { headers: auth() },
    );
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(await csv.text()).toContain('Retrieval improves accuracy.');

    const rejected = await fetch(
      `${base}/api/export?run=${runId}&kind=sources&format=docx`,
      { headers: auth() },
    );
    expect(rejected.status).toBe(400);
  });

  it('exports a draft as a Word document', async () => {
    const review = await fetch(`${base}/api/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
        origin: base,
      },
      body: JSON.stringify({ runId, writer: 'template' }),
    });
    const { draftId } = (await review.json()) as { draftId: string };

    const docx = await fetch(
      `${base}/api/export?run=${runId}&kind=draft&format=docx&draft=${draftId}`,
      { headers: auth() },
    );
    expect(docx.status).toBe(200);
    expect(docx.headers.get('content-type')).toContain('wordprocessingml');
    expect(docx.headers.get('content-disposition')).toContain('.docx');
    const bytes = Buffer.from(await docx.arrayBuffer());
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(bytes.includes(Buffer.from('word/document.xml'))).toBe(true);
  });

  it('passes keys and the polite-pool email from the UI to citation searching', async () => {
    const before = openAlexRequests.length;
    const response = await fetch(`${base}/api/chase`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-winnow-token': token,
      },
      body: JSON.stringify({
        runId,
        directions: ['backward'],
        limit: 5,
        mailto: 'ada@example.org',
        openAlexApiKey: 'oa-ui-key',
        s2ApiKey: 's2-ui-key',
      }),
    });
    expect(response.status).toBe(200);
    const requests = openAlexRequests.slice(before);
    expect(
      requests.some(
        (request) =>
          request.auth === 'Bearer oa-ui-key' &&
          request.mailto === 'ada@example.org',
      ),
    ).toBe(true);
    const state = await (
      await fetch(`${base}/api/state`, { headers: auth() })
    ).json();
    expect(JSON.stringify(state)).not.toContain('oa-ui-key');
  });
});
