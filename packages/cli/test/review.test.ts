import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initProject } from '../../core/src/project/project.js';
import {
  createRun,
  recordScreeningDecision,
  saveRunSources,
} from '../../core/src/project/db.js';
import { recordExtraction } from '../../core/src/extraction/extraction.js';
import type { RankedSource } from '../../core/src/types.js';

const cliPath = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'winnow-review-'));
  temporaryDirectories.push(directory);
  return directory;
}

function source(): RankedSource {
  return {
    source: {
      id: 'doi:10.1/a',
      title: 'A study',
      authors: ['Lovelace, Ada'],
      year: 2024,
      venue: 'Journal of Testing',
      type: 'article',
      doi: '10.1/a',
      url: 'https://doi.org/10.1/a',
      abstract: 'The results show that retrieval improves accuracy.',
      sourceProvider: 'openalex',
    },
    verification: {
      identity: 'verified',
      matchCategory: 'exact',
      integrity: ['none_found'],
      linkStatus: 'no_url',
      completeness: { status: 'complete' },
      confidence: 1,
      provider: 'crossref',
      checkedAt: '2026-11-16T00:00:00.000Z',
      evidence: {},
    },
    citability: 'citable',
    rrfScore: 1 / 61,
    rank: 1,
    selected: true,
    providers: [{ provider: 'openalex', rank: 1 }],
  };
}

async function runCli(
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const result = await execFileAsync(process.execPath, [cliPath, ...args], {
      maxBuffer: 10 * 1024 * 1024,
    });
    return {
      code: 0,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  } catch (error) {
    const failure = error as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
    };
    return {
      code: typeof failure.code === 'number' ? failure.code : 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
    };
  }
}

describe('review remote-model consent', () => {
  it('refuses a remote model endpoint without --allow-remote-model', async () => {
    const parent = await temporaryDirectory();
    const project = await initProject('demo', parent);
    const runId = 'run-review-1';
    createRun(project.db, { id: runId, query: 'testing', config: {} });
    saveRunSources(project.db, runId, 'testing', [source()]);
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
    project.db.close();

    const result = await runCli([
      'review',
      project.root,
      '--writer',
      'model',
      '--model',
      'test',
      '--base-url',
      'https://llm.example.com/v1',
      '--format',
      'json',
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Refusing to send model data');
    expect(result.stderr).toContain('--allow-remote-model');
  });
});
describe('review with a brief', () => {
  async function seededProject(): Promise<string> {
    const parent = await temporaryDirectory();
    const project = await initProject('demo', parent);
    const runId = 'run-review-2';
    createRun(project.db, { id: runId, query: 'testing', config: {} });
    saveRunSources(project.db, runId, 'testing', [source()]);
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
    project.db.close();
    return project.root;
  }

  it('writes an argument when the brief mode is argue', async () => {
    const root = await seededProject();
    const briefPath = path.join(root, 'briefs', 'argue.md');
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(path.dirname(briefPath), { recursive: true });
    await writeFile(
      briefPath,
      '---\nmode: argue\nthesis: Retrieval improves accuracy.\n---\n',
    );
    const stancePath = path.join(root, 'stance.csv');
    await writeFile(stancePath, 'source_id,stance\ndoi:10.1/a,supports\n');
    const labelled = await runCli([
      'stance',
      root,
      '--run',
      'run-review-2',
      '--thesis',
      'Retrieval improves accuracy.',
      '--decisions',
      stancePath,
      '--reviewer',
      'ada',
    ]);
    expect(labelled.code).toBe(0);

    const result = await runCli([
      'review',
      root,
      '--run',
      'run-review-2',
      '--brief',
      briefPath,
      '--no-save',
    ]);

    expect(result.stderr).toContain('brief mode is argue');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('# Argument: Retrieval improves accuracy.');
  });

  it('rejects a non-numeric model timeout', async () => {
    const root = await seededProject();

    const result = await runCli([
      'review',
      root,
      '--writer',
      'model',
      '--model',
      'test',
      '--model-timeout',
      'soon',
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Model timeout must be a positive number');
  });

  it('asks for chase seeds', async () => {
    const root = await seededProject();

    const result = await runCli(['chase', root]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Chase needs seeds');

    const parent = await temporaryDirectory();
    const empty = await initProject('empty', parent);
    empty.db.close();
    const fromIncluded = await runCli(['chase', empty.root, '--from-included']);
    expect(fromIncluded.code).toBe(2);
    expect(fromIncluded.stderr).toContain('needs a run');
  });

  it('attests only sources the indexes cannot check, and needs a note', async () => {
    const root = await seededProject();

    const noSource = await runCli(['attest', root]);
    expect(noSource.code).toBe(2);
    expect(noSource.stderr).toContain('--list');

    const noNote = await runCli(['attest', root, '--source', 'doi:10.1/a']);
    expect(noNote.code).toBe(2);
    expect(noNote.stderr).toContain('--note');

    const verified = await runCli(['attest', root, '--source', 'doi:10.1/a', '--note', 'Read it']);
    expect(verified.code).toBe(2);
    expect(verified.stderr).toContain('already verified');
  });
});
