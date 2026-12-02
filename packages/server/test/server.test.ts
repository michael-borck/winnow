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
let base = '';
let token = '';
let runId = '';
let emptyRunId = '';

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

function startServer(projectRoot: string): Promise<number> {
  const processHandle = spawn(
    process.execPath,
    [serverPath, `--project=${projectRoot}`],
    {
      env: {
        ...process.env,
        WINNOW_PORT: '0',
        WINNOW_READY_JSON: '1',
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

  const port = await startServer(project.root);
  base = `http://127.0.0.1:${port}`;
  const response = await fetch(`${base}/api/session`);
  const session = (await response.json()) as { token: string };
  token = session.token;
});

afterAll(async () => {
  await stopServer();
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
