import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject } from '../src/project/project.js';
import {
  createRun,
  finishRun,
  getStoredVerification,
  loadRunSources,
  recordScreeningDecision,
  saveRunSources,
} from '../src/project/db.js';
import { attestable, attestSource, AttestationError, withdrawAttestation } from '../src/project/attest.js';
import { includedSources } from '../src/project/chaseRun.js';
import { citability } from '../src/verification/citability.js';
import { recordExtraction } from '../src/extraction/extraction.js';
import {
  buildEvidenceBundle,
  checkDraft,
  generateTemplateDraft,
  renderDraftMarkdown,
} from '../src/drafting/drafting.js';
import type { RankedSource, VerificationRecord } from '../src/types.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

function record(overrides: Partial<VerificationRecord>): VerificationRecord {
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
    ...overrides,
  };
}

function ranked(id: string, title: string, rank: number, verification: VerificationRecord, doi?: string): RankedSource {
  return {
    source: {
      id,
      title,
      authors: ['Hopper, Grace'],
      year: 2019,
      type: doi ? 'article' : 'website',
      ...(doi ? { doi } : { url: 'https://agency.example/report' }),
      abstract: 'A short search snippet.',
      sourceProvider: doi ? 'openalex' : 'web',
    },
    verification,
    citability: citability(verification),
    rrfScore: 1 / (60 + rank),
    rank,
    selected: true,
    providers: [{ provider: doi ? 'openalex' : 'web', rank }],
  };
}

async function setup() {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'winnow-attest-'));
  temporaryDirectories.push(parent);
  const project = await initProject('demo', parent);
  const runId = 'run-attest';
  createRun(project.db, { id: runId, query: 'grey', config: {} });
  saveRunSources(project.db, runId, 'grey', [
    ranked('web:report', 'An agency report', 1, record({
      identity: 'unverified',
      matchCategory: 'not_indexed_expected',
      confidence: 0.2,
      provider: 'web',
    })),
    ranked('doi:10.1/ok', 'A verified article', 2, record({}), '10.1/ok'),
    ranked('doi:10.1/missing', 'A DOI that does not resolve', 3, record({
      identity: 'not_found',
      matchCategory: 'none',
    }), '10.1/missing'),
    ranked('doi:10.1/slow', 'A DOI check that timed out', 4, record({
      identity: 'unverified',
      matchCategory: 'none',
      completeness: { status: 'incomplete', service: 'crossref', reason: 'timeout' },
    }), '10.1/slow'),
  ]);
  finishRun(project.db, runId, {
    outputSha256: 'x',
    stages: { retrieve: 'ok' },
    componentHealth: { failed: false },
  });
  return { project, runId };
}

describe('attestation', () => {
  it('is allowed only for sources the indexes could not check', async () => {
    const { project } = await setup();
    const stored = (id: string) => getStoredVerification(project.db, id)!;
    expect(attestable(stored('web:report')).ok).toBe(true);
    expect(attestable(stored('doi:10.1/ok')).reason).toContain('already verified');
    expect(attestable(stored('doi:10.1/missing')).reason).toContain('does not resolve');
    expect(attestable(stored('doi:10.1/slow')).reason).toContain('did not finish');
    expect(() =>
      attestSource(project.db, { sourceId: 'doi:10.1/missing', reviewer: 'ada', note: 'Looked' }),
    ).toThrow(AttestationError);
    expect(() =>
      attestSource(project.db, { sourceId: 'web:report', reviewer: 'ada', note: ' ' }),
    ).toThrow('note');
    project.db.close();
  });

  it('makes a source citable_attested with pasted text, and withdrawing undoes it', async () => {
    const { project, runId } = await setup();
    attestSource(project.db, {
      sourceId: 'web:report',
      reviewer: 'ada',
      note: 'Read the full report on the agency site',
      text: 'The agency found that retrieval reduced errors by a third.',
      runId,
    });

    const report = loadRunSources(project.db, runId).find((item) => item.source.id === 'web:report')!;
    expect(citability(report.verification)).toBe('citable_attested');
    expect(report.source.abstract).toBe(
      'A short search snippet.\n\nThe agency found that retrieval reduced errors by a third.',
    );
    expect(report.verification.evidence.attestation).toMatchObject({ reviewer: 'ada' });

    // Replay, rerun and the provider record ignore the attestation.
    const providerOnly = loadRunSources(project.db, runId, { attestations: false }).find(
      (item) => item.source.id === 'web:report',
    )!;
    expect(citability(providerOnly.verification)).toBe('not_citable');
    expect(providerOnly.source.abstract).toBe('A short search snippet.');
    expect(getStoredVerification(project.db, 'web:report')!.identity).toBe('unverified');

    withdrawAttestation(project.db, { sourceId: 'web:report', reviewer: 'ada' });
    const after = loadRunSources(project.db, runId).find((item) => item.source.id === 'web:report')!;
    expect(citability(after.verification)).toBe('not_citable');
    expect(() => withdrawAttestation(project.db, { sourceId: 'web:report', reviewer: 'ada' })).toThrow(
      'not attested',
    );
    project.db.close();
  });

  it('carries the provider record into a chase run, not the attestation', async () => {
    const { project, runId } = await setup();
    recordScreeningDecision(project.db, { runId, sourceId: 'web:report', decision: 'include', reviewer: 'ada' });
    attestSource(project.db, { sourceId: 'web:report', reviewer: 'ada', note: 'Read it', text: 'Pasted.' });
    const [carried] = includedSources(project.db, runId);
    expect(carried!.verification.identity).toBe('unverified');
    expect(carried!.source.abstract).toBe('A short search snippet.');
    project.db.close();
  });

  it('lets a draft cite an attested source with a quote from the pasted text', async () => {
    const { project, runId } = await setup();
    recordScreeningDecision(project.db, { runId, sourceId: 'web:report', decision: 'include', reviewer: 'ada' });
    attestSource(project.db, {
      sourceId: 'web:report',
      reviewer: 'ada',
      note: 'Read the full report',
      text: 'The agency found that retrieval reduced errors by a third.',
    });
    recordExtraction(project.db, {
      runId,
      sourceId: 'web:report',
      field: 'finding',
      value: 'Retrieval reduced errors by a third.',
      quote: 'retrieval reduced errors by a third',
      reviewer: 'ada',
    });

    const bundle = buildEvidenceBundle(project.db, runId, ['finding']);
    expect(bundle.claims).toHaveLength(1);
    expect(bundle.claims[0]!.citability).toBe('citable_attested');
    const draft = checkDraft(bundle, generateTemplateDraft(bundle));
    const evidence = draft.sentences.filter((item) => item.citations.includes('web:report'));
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence.every((item) => item.status === 'kept')).toBe(true);
    expect(renderDraftMarkdown(bundle, draft)).toContain('[attested]');
    project.db.close();
  });
});
