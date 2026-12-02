import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AcademicSource,
  IntegrityNotice,
  LinkStatus,
  ModelArtifact,
  ProviderReference,
  RankedSource,
  RetrievalPayload,
  ScreeningDecision,
  ScreeningReasonCode,
  ScreeningRelevance,
  ScreeningStance,
  VerificationRecord,
} from '../types.js';
import { citability } from '../verification/citability.js';
import { normaliseText } from '../text/normalise.js';
import { stableHash } from '../text/ids.js';
import { briefId, type Brief } from '../brief/brief.js';

export const LATEST_SCHEMA_VERSION = 9;

const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_PROJECT_PAYLOAD_BYTES = 250 * 1024 * 1024;

export interface RunRow {
  id: string;
  project_id: string | null;
  started_at: string;
  finished_at: string | null;
  query: string;
  config_json: string;
  stages_json: string;
  component_health_json: string;
  output_sha256: string | null;
  status: string;
  model_name: string | null;
  model_digest: string | null;
}

export interface ModelArtifactRow {
  name: string;
  digest: string | null;
  quantization: string | null;
  source: string;
  revision: string | null;
  size: number | null;
  endpoint: string;
  details_json: string | null;
  verified_at: string;
}

export interface PayloadRow {
  id: string;
  run_id: string;
  provider: string;
  query: string;
  url: string | null;
  fetched_at: string;
  sha256: string;
  compression: string;
  path: string;
  size: number;
}

export interface StoredSource {
  source: AcademicSource;
  verification: VerificationRecord;
  rrfScore: number;
  rank: number;
  selected: boolean;
  providers: ProviderReference[];
}

export interface ScreeningRow {
  id: string;
  run_id: string | null;
  source_id: string;
  decision: ScreeningDecision;
  relevance: ScreeningRelevance | null;
  reason_code: ScreeningReasonCode | null;
  reason: string | null;
  tags_json: string | null;
  reviewer: string;
  decided_at: string;
}

export interface ScreeningSuggestionRow {
  id: string;
  run_id: string | null;
  source_id: string;
  suggested_decision: ScreeningDecision;
  suggested_relevance: ScreeningRelevance | null;
  confidence: number | null;
  rationale: string | null;
  method: string;
  model: string | null;
  created_at: string;
}

export interface ExtractionRow {
  id: string;
  run_id: string | null;
  source_id: string;
  field: string;
  value: string;
  quote: string | null;
  location: string | null;
  reviewer: string;
  confirmed_at: string;
}

export interface ExtractionSuggestionRow {
  id: string;
  run_id: string | null;
  source_id: string;
  field: string;
  value: string;
  quote: string | null;
  location: string | null;
  confidence: number | null;
  method: string;
  model: string | null;
  created_at: string;
}

export interface DraftRow {
  id: string;
  run_id: string | null;
  parent_id: string | null;
  mode: string;
  writer: string;
  model: string | null;
  markdown: string;
  structured_json: string;
  bundle_json: string | null;
  basis_json: string;
  created_at: string;
}

export interface StanceRow {
  id: string;
  run_id: string | null;
  source_id: string;
  target: string;
  target_hash: string;
  label: ScreeningStance;
  quote: string | null;
  rationale: string | null;
  reviewer: string;
  confirmed_at: string;
}

export interface StanceSuggestionRow {
  id: string;
  run_id: string | null;
  source_id: string;
  target: string;
  target_hash: string;
  suggested_label: ScreeningStance;
  confidence: number | null;
  rationale: string | null;
  quote: string | null;
  method: string;
  model: string | null;
  created_at: string;
}

export function migrate(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      query TEXT NOT NULL,
      config_json TEXT NOT NULL,
      stages_json TEXT NOT NULL DEFAULT '{}',
      component_health_json TEXT NOT NULL DEFAULT '{}',
      output_sha256 TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      model_name TEXT,
      model_digest TEXT
    );

    CREATE TABLE IF NOT EXISTS briefs (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      question TEXT,
      thesis TEXT,
      mode TEXT NOT NULL,
      scope_json TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      criteria_json TEXT NOT NULL,
      counter INTEGER NOT NULL,
      raw_text TEXT NOT NULL,
      path TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      authors_json TEXT NOT NULL,
      year INTEGER,
      venue TEXT,
      type TEXT,
      citation_count INTEGER,
      citation_provider TEXT,
      citation_collected_at TEXT,
      work_key TEXT,
      variant_of TEXT,
      is_version_of_record INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS identifiers (
      source_id TEXT NOT NULL,
      scheme TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (source_id, scheme, value),
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS verifications (
      source_id TEXT PRIMARY KEY,
      identity TEXT NOT NULL,
      match_category TEXT NOT NULL,
      integrity_json TEXT NOT NULL,
      link_status TEXT NOT NULL,
      completeness_json TEXT NOT NULL,
      confidence REAL NOT NULL,
      provider TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS source_text (
      source_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      normalised_text TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      licence TEXT,
      fetched_at TEXT NOT NULL,
      PRIMARY KEY (source_id, kind),
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS raw_payloads (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      query TEXT NOT NULL,
      url TEXT,
      fetched_at TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      compression TEXT NOT NULL,
      path TEXT NOT NULL,
      size INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS run_sources (
      run_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      query TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_rank INTEGER,
      rrf_score REAL NOT NULL,
      rank INTEGER NOT NULL,
      selected INTEGER NOT NULL,
      raw_payload_id TEXT,
      PRIMARY KEY (run_id, source_id, provider),
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS screening (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      source_id TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('include', 'exclude', 'maybe')),
      relevance TEXT,
      reason_code TEXT,
      reason TEXT,
      tags_json TEXT,
      reviewer TEXT NOT NULL,
      decided_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS screening_suggestions (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      source_id TEXT NOT NULL,
      suggested_decision TEXT NOT NULL CHECK (suggested_decision IN ('include', 'exclude', 'maybe')),
      suggested_relevance TEXT,
      confidence REAL,
      rationale TEXT,
      method TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_screening_source
      ON screening(source_id);
    CREATE INDEX IF NOT EXISTS idx_screening_suggestions_source
      ON screening_suggestions(source_id);

    CREATE TABLE IF NOT EXISTS extraction (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      source_id TEXT NOT NULL,
      field TEXT NOT NULL,
      value TEXT NOT NULL,
      quote TEXT,
      location TEXT,
      reviewer TEXT NOT NULL,
      confirmed_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS extraction_suggestions (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      source_id TEXT NOT NULL,
      field TEXT NOT NULL,
      value TEXT NOT NULL,
      quote TEXT,
      location TEXT,
      confidence REAL,
      method TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_extraction_source_field
      ON extraction(source_id, field);
    CREATE INDEX IF NOT EXISTS idx_extraction_suggestions_source_field
      ON extraction_suggestions(source_id, field);

    CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      parent_id TEXT,
      mode TEXT NOT NULL,
      writer TEXT NOT NULL,
      model TEXT,
      markdown TEXT NOT NULL,
      structured_json TEXT NOT NULL,
      bundle_json TEXT,
      basis_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS stances (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      source_id TEXT NOT NULL,
      target TEXT NOT NULL,
      target_hash TEXT NOT NULL,
      label TEXT NOT NULL CHECK (label IN ('supports', 'opposes', 'mixed', 'unclear')),
      quote TEXT,
      rationale TEXT,
      reviewer TEXT NOT NULL,
      confirmed_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stance_suggestions (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      source_id TEXT NOT NULL,
      target TEXT NOT NULL,
      target_hash TEXT NOT NULL,
      suggested_label TEXT NOT NULL CHECK (suggested_label IN ('supports', 'opposes', 'mixed', 'unclear')),
      confidence REAL,
      rationale TEXT,
      quote TEXT,
      method TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_stances_target
      ON stances(target_hash, source_id);
    CREATE INDEX IF NOT EXISTS idx_stance_suggestions_target
      ON stance_suggestions(target_hash, source_id);

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attestations (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('attest', 'withdraw')),
      reviewer TEXT NOT NULL,
      note TEXT NOT NULL,
      text TEXT,
      run_id TEXT,
      at TEXT NOT NULL,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_attestations_source
      ON attestations(source_id, at);

    CREATE TABLE IF NOT EXISTS model_artifacts (
      name TEXT PRIMARY KEY,
      digest TEXT,
      quantization TEXT,
      source TEXT NOT NULL,
      revision TEXT,
      size INTEGER,
      endpoint TEXT NOT NULL,
      details_json TEXT,
      verified_at TEXT NOT NULL
    );
  `);

  const existing = db
    .prepare('SELECT version FROM schema_version ORDER BY version DESC LIMIT 1')
    .get() as { version: number } | undefined;

  if (!existing) {
    db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(
      LATEST_SCHEMA_VERSION,
      new Date().toISOString(),
    );
  } else if (existing.version < LATEST_SCHEMA_VERSION) {
    addColumnIfMissing(db, 'screening', 'relevance', 'TEXT');
    addColumnIfMissing(db, 'screening', 'reason_code', 'TEXT');
    addColumnIfMissing(db, 'screening', 'tags_json', 'TEXT');
    addColumnIfMissing(db, 'drafts', 'model', 'TEXT');
    addColumnIfMissing(db, 'drafts', 'parent_id', 'TEXT');
    addColumnIfMissing(db, 'drafts', 'bundle_json', 'TEXT');
    addColumnIfMissing(db, 'sources', 'work_key', 'TEXT');
    addColumnIfMissing(db, 'sources', 'variant_of', 'TEXT');
    addColumnIfMissing(db, 'sources', 'is_version_of_record', 'INTEGER');
    addColumnIfMissing(db, 'runs', 'model_name', 'TEXT');
    addColumnIfMissing(db, 'runs', 'model_digest', 'TEXT');
    db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(
      LATEST_SCHEMA_VERSION,
      new Date().toISOString(),
    );
  }
}

export function createRun(
  db: DatabaseSync,
  input: { id: string; query: string; config: Record<string, unknown> },
): void {
  db.prepare(
    `INSERT INTO runs (id, project_id, started_at, query, config_json, stages_json, component_health_json, status)
     VALUES (?, NULL, ?, ?, ?, '{}', '{}', 'running')`,
  ).run(input.id, new Date().toISOString(), input.query, JSON.stringify(input.config));
}

export function saveBrief(db: DatabaseSync, brief: Brief): string {
  const id = briefId(brief);
  db.prepare(
    `INSERT INTO briefs
     (id, project_id, question, thesis, mode, scope_json, filters_json, criteria_json, counter, raw_text, path, created_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       question = excluded.question,
       thesis = excluded.thesis,
       mode = excluded.mode,
       scope_json = excluded.scope_json,
       filters_json = excluded.filters_json,
       criteria_json = excluded.criteria_json,
       counter = excluded.counter,
       raw_text = excluded.raw_text,
       path = excluded.path`,
  ).run(
    id,
    brief.question ?? null,
    brief.thesis ?? null,
    brief.mode,
    JSON.stringify(brief.scope),
    JSON.stringify(brief.filters),
    JSON.stringify(brief.criteria),
    brief.counter ? 1 : 0,
    brief.raw,
    brief.path ?? null,
    new Date().toISOString(),
  );
  return id;
}

export async function savePayload(
  db: DatabaseSync,
  projectRoot: string,
  runId: string,
  payload: RetrievalPayload,
): Promise<string> {
  const directory = path.join(projectRoot, 'payloads');
  await mkdir(directory, { recursive: true });

  const relativePath = path.join('payloads', `${payload.id}.json.gz`);
  const absolutePath = path.join(projectRoot, relativePath);
  const compressed = gzipSync(Buffer.from(payload.body, 'utf8'));

  if (compressed.byteLength > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `Payload ${payload.id} is ${compressed.byteLength} bytes; the per-payload cap is ${MAX_PAYLOAD_BYTES}`,
    );
  }

  const existing = db
    .prepare('SELECT size FROM raw_payloads WHERE id = ?')
    .get(payload.id) as { size: number } | undefined;
  const totalRow = db
    .prepare('SELECT COALESCE(SUM(size), 0) AS total FROM raw_payloads')
    .get() as { total: number };
  const projected =
    Number(totalRow.total) - (existing?.size ?? 0) + compressed.byteLength;
  if (projected > MAX_PROJECT_PAYLOAD_BYTES) {
    throw new Error(
      `Project payload storage would reach ${projected} bytes; the cap is ${MAX_PROJECT_PAYLOAD_BYTES}`,
    );
  }

  await writeFile(absolutePath, compressed);
  db.prepare(
    `INSERT OR REPLACE INTO raw_payloads
     (id, run_id, provider, query, url, fetched_at, sha256, compression, path, size)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'gzip', ?, ?)`,
  ).run(
    payload.id,
    runId,
    payload.provider,
    payload.query,
    payload.url,
    payload.fetchedAt,
    stableHash(payload.body),
    relativePath,
    compressed.byteLength,
  );

  return payload.id;
}

export function saveRunSources(
  db: DatabaseSync,
  runId: string,
  query: string,
  sources: RankedSource[],
): void {
  const insertSource = db.prepare(
    `INSERT INTO sources
     (id, title, authors_json, year, venue, type, citation_count, citation_provider, citation_collected_at, work_key, variant_of, is_version_of_record, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       authors_json = excluded.authors_json,
       year = excluded.year,
       venue = excluded.venue,
       type = excluded.type,
       citation_count = excluded.citation_count,
       citation_provider = excluded.citation_provider,
       citation_collected_at = excluded.citation_collected_at,
       work_key = excluded.work_key,
       variant_of = excluded.variant_of,
       is_version_of_record = excluded.is_version_of_record`,
  );
  const insertIdentifier = db.prepare(
    `INSERT OR IGNORE INTO identifiers (source_id, scheme, value) VALUES (?, ?, ?)`,
  );
  const insertVerification = db.prepare(
    `INSERT INTO verifications
     (source_id, identity, match_category, integrity_json, link_status, completeness_json, confidence, provider, checked_at, evidence_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source_id) DO UPDATE SET
       identity = excluded.identity,
       match_category = excluded.match_category,
       integrity_json = excluded.integrity_json,
       link_status = excluded.link_status,
       completeness_json = excluded.completeness_json,
       confidence = excluded.confidence,
       provider = excluded.provider,
       checked_at = excluded.checked_at,
       evidence_json = excluded.evidence_json`,
  );
  const insertText = db.prepare(
    `INSERT INTO source_text
     (source_id, kind, text, normalised_text, sha256, licence, fetched_at)
     VALUES (?, 'abstract', ?, ?, ?, NULL, ?)
     ON CONFLICT(source_id, kind) DO UPDATE SET
       text = excluded.text,
       normalised_text = excluded.normalised_text,
       sha256 = excluded.sha256,
       fetched_at = excluded.fetched_at`,
  );
  const insertContext = db.prepare(
    `INSERT INTO source_text
     (source_id, kind, text, normalised_text, sha256, licence, fetched_at)
     VALUES (?, 'citation_context', ?, ?, ?, NULL, ?)
     ON CONFLICT(source_id, kind) DO UPDATE SET
       text = excluded.text,
       normalised_text = excluded.normalised_text,
       sha256 = excluded.sha256,
       fetched_at = excluded.fetched_at`,
  );
  const insertRunSource = db.prepare(
    `INSERT OR REPLACE INTO run_sources
     (run_id, source_id, query, provider, provider_rank, rrf_score, rank, selected, raw_payload_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  db.exec('BEGIN');
  try {
    for (const item of sources) {
      const { source, verification } = item;
      insertSource.run(
        source.id,
        source.title,
        JSON.stringify(source.authors),
        source.year,
        source.venue ?? null,
        source.type ?? null,
        source.citationCount ?? null,
        source.citationProvider ?? null,
        source.citationCollectedAt ?? null,
        source.workKey ?? null,
        source.variantOf ?? null,
        source.isVersionOfRecord == null ? null : source.isVersionOfRecord ? 1 : 0,
        new Date().toISOString(),
      );

      if (source.doi) insertIdentifier.run(source.id, 'doi', source.doi.toLowerCase());
      for (const doi of source.alternateDois ?? []) {
        insertIdentifier.run(source.id, 'doi', doi.toLowerCase());
      }
      if (source.url) insertIdentifier.run(source.id, 'url', source.url);

      insertVerification.run(
        source.id,
        verification.identity,
        verification.matchCategory,
        JSON.stringify(verification.integrity),
        verification.linkStatus,
        JSON.stringify(verification.completeness),
        verification.confidence,
        verification.provider,
        verification.checkedAt,
        JSON.stringify(verification.evidence),
      );

      if (source.abstract) {
        const normalised = normaliseText(source.abstract);
        insertText.run(
          source.id,
          source.abstract,
          normalised,
          stableHash(normalised),
          new Date().toISOString(),
        );
      }

      if (source.citationContexts?.length) {
        const text = JSON.stringify(source.citationContexts);
        insertContext.run(
          source.id,
          text,
          normaliseText(source.citationContexts.join(' ')),
          stableHash(text),
          new Date().toISOString(),
        );
      }

      for (const provider of item.providers) {
        insertRunSource.run(
          runId,
          source.id,
          query,
          provider.provider,
          provider.rank,
          item.rrfScore,
          item.rank,
          item.selected ? 1 : 0,
          provider.payloadId ?? null,
        );
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function finishRun(
  db: DatabaseSync,
  runId: string,
  input: {
    outputSha256: string;
    stages: Record<string, unknown>;
    componentHealth: Record<string, unknown>;
  },
): void {
  db.prepare(
    `UPDATE runs
     SET finished_at = ?, stages_json = ?, component_health_json = ?, output_sha256 = ?, status = ?
     WHERE id = ?`,
  ).run(
    new Date().toISOString(),
    JSON.stringify(input.stages),
    JSON.stringify(input.componentHealth),
    input.outputSha256,
    input.componentHealth.failed ? 'partial' : 'ok',
    runId,
  );
}

export function recordAuditEvent(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    actor: 'system' | 'user' | 'model';
    action: string;
    payload: unknown;
    at?: string;
  },
): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO audit_events (id, run_id, at, actor, action, payload_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.runId ?? null,
    input.at ?? new Date().toISOString(),
    input.actor,
    input.action,
    JSON.stringify(input.payload),
  );
  return id;
}

export function recordModelArtifact(
  db: DatabaseSync,
  artifact: ModelArtifact,
): { changed: boolean; previousDigest: string | null } {
  const existing = getModelArtifact(db, artifact.name);
  const changed = existing
    ? existing.digest !== artifact.digest
    : false;
  const previousDigest = existing?.digest ?? null;

  db.prepare(
    `INSERT INTO model_artifacts
     (name, digest, quantization, source, revision, size, endpoint, details_json, verified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET
       digest = excluded.digest,
       quantization = excluded.quantization,
       source = excluded.source,
       revision = excluded.revision,
       size = excluded.size,
       endpoint = excluded.endpoint,
       details_json = excluded.details_json,
       verified_at = excluded.verified_at`,
  ).run(
    artifact.name,
    artifact.digest,
    artifact.quantization,
    artifact.source,
    artifact.revision,
    artifact.size,
    artifact.endpoint,
    artifact.details ? JSON.stringify(artifact.details) : null,
    artifact.verifiedAt,
  );

  return { changed, previousDigest };
}

export function getModelArtifact(
  db: DatabaseSync,
  name: string,
): ModelArtifactRow | null {
  const row = db
    .prepare('SELECT * FROM model_artifacts WHERE name = ?')
    .get(name) as ModelArtifactRow | undefined;
  return row ?? null;
}

export function setRunModel(
  db: DatabaseSync,
  runId: string,
  input: { name: string; digest: string | null },
): void {
  db.prepare(
    'UPDATE runs SET model_name = ?, model_digest = ? WHERE id = ?',
  ).run(input.name, input.digest, runId);
}

export function getRun(db: DatabaseSync, runId: string): RunRow | null {
  const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as
    | RunRow
    | undefined;
  return row ?? null;
}

export function getPayloads(db: DatabaseSync, runId: string): PayloadRow[] {
  return db
    .prepare('SELECT * FROM raw_payloads WHERE run_id = ? ORDER BY provider ASC')
    .all(runId) as unknown as PayloadRow[];
}

export interface AttestationRow {
  id: string;
  source_id: string;
  action: 'attest' | 'withdraw';
  reviewer: string;
  note: string;
  text: string | null;
  run_id: string | null;
  at: string;
}

/** Append an attestation or a withdrawal. The latest row per source wins. */
export function recordAttestation(
  db: DatabaseSync,
  input: {
    sourceId: string;
    action: 'attest' | 'withdraw';
    reviewer: string;
    note: string;
    text?: string;
    runId?: string;
    at?: string;
  },
): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO attestations (id, source_id, action, reviewer, note, text, run_id, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.sourceId,
    input.action,
    input.reviewer,
    input.note,
    input.text ?? null,
    input.runId ?? null,
    input.at ?? new Date().toISOString(),
  );
  return id;
}

/** The current attestation for a source, or null if none or withdrawn. */
export function getAttestation(
  db: DatabaseSync,
  sourceId: string,
): AttestationRow | null {
  const row = db
    .prepare(
      'SELECT * FROM attestations WHERE source_id = ? ORDER BY at DESC, rowid DESC LIMIT 1',
    )
    .get(sourceId) as AttestationRow | undefined;
  return row && row.action === 'attest' ? row : null;
}

/** The verification axes as the providers left them, without attestation. */
export function getStoredVerification(
  db: DatabaseSync,
  sourceId: string,
): VerificationRecord | null {
  const row = db
    .prepare('SELECT * FROM verifications WHERE source_id = ?')
    .get(sourceId) as
    | {
        identity: VerificationRecord['identity'];
        match_category: VerificationRecord['matchCategory'];
        integrity_json: string;
        link_status: LinkStatus;
        completeness_json: string;
        confidence: number;
        provider: string;
        checked_at: string;
        evidence_json: string;
      }
    | undefined;
  if (!row) return null;
  return {
    identity: row.identity,
    matchCategory: row.match_category,
    integrity: JSON.parse(row.integrity_json) as IntegrityNotice[],
    linkStatus: row.link_status,
    completeness: JSON.parse(row.completeness_json) as VerificationRecord['completeness'],
    confidence: row.confidence,
    provider: row.provider,
    checkedAt: row.checked_at,
    evidence: JSON.parse(row.evidence_json) as Record<string, unknown>,
  };
}

/**
 * Apply a reviewer's attestation: identity becomes user_attested, which
 * citability() turns into citable_attested, and any text the reviewer pasted
 * joins the stored abstract so quotes from it can be checked.
 */
export function applyAttestation(
  source: AcademicSource,
  verification: VerificationRecord,
  attestation: AttestationRow,
): { source: AcademicSource; verification: VerificationRecord } {
  const text = attestation.text?.trim();
  return {
    source: text
      ? { ...source, abstract: source.abstract ? `${source.abstract}\n\n${text}` : text }
      : source,
    verification: {
      ...verification,
      identity: 'user_attested',
      completeness: { status: 'complete' },
      checkedAt: attestation.at,
      evidence: {
        ...verification.evidence,
        attestation: {
          reviewer: attestation.reviewer,
          note: attestation.note,
          at: attestation.at,
          stored: { identity: verification.identity },
        },
      },
    },
  };
}

export function loadRunSources(
  db: DatabaseSync,
  runId: string,
  options: { attestations?: boolean } = {},
): StoredSource[] {
  const useAttestations = options.attestations !== false;
  const rows = db
    .prepare('SELECT * FROM run_sources WHERE run_id = ? ORDER BY rank ASC, provider ASC')
    .all(runId) as Array<{
    run_id: string;
    source_id: string;
    query: string;
    provider: string;
    provider_rank: number | null;
    rrf_score: number;
    rank: number;
    selected: number;
    raw_payload_id: string | null;
  }>;

  const bySource = new Map<string, StoredSource>();

  for (const row of rows) {
    let item = bySource.get(row.source_id);
    if (!item) {
      const sourceRow = db
        .prepare('SELECT * FROM sources WHERE id = ?')
        .get(row.source_id) as
        | {
            id: string;
            title: string;
            authors_json: string;
            year: number | null;
            venue: string | null;
            type: string | null;
            citation_count: number | null;
            citation_provider: string | null;
            citation_collected_at: string | null;
            work_key: string | null;
            variant_of: string | null;
            is_version_of_record: number | null;
          }
        | undefined;
      const verificationRow = db
        .prepare('SELECT * FROM verifications WHERE source_id = ?')
        .get(row.source_id) as
        | {
            identity: VerificationRecord['identity'];
            match_category: VerificationRecord['matchCategory'];
            integrity_json: string;
            link_status: LinkStatus;
            completeness_json: string;
            confidence: number;
            provider: string;
            checked_at: string;
            evidence_json: string;
          }
        | undefined;
      if (!sourceRow || !verificationRow) {
        throw new Error(`Incomplete stored record for ${row.source_id}`);
      }

      const doiRows = db
        .prepare("SELECT value FROM identifiers WHERE source_id = ? AND scheme = 'doi'")
        .all(row.source_id) as Array<{ value: string }>;
      const dois = [
        ...new Set(doiRows.map((item) => item.value)),
      ].sort();
      const primaryDoi =
        dois.find((value) => row.source_id === `doi:${value}`) ?? dois[0];
      const alternateDois = dois.filter((value) => value !== primaryDoi);
      const urlRow = db
        .prepare("SELECT value FROM identifiers WHERE source_id = ? AND scheme = 'url' LIMIT 1")
        .get(row.source_id) as { value: string } | undefined;
      const textRow = db
        .prepare("SELECT text FROM source_text WHERE source_id = ? AND kind = 'abstract'")
        .get(row.source_id) as { text: string } | undefined;
      const contextRow = db
        .prepare("SELECT text FROM source_text WHERE source_id = ? AND kind = 'citation_context'")
        .get(row.source_id) as { text: string } | undefined;

      const source: AcademicSource = {
        id: sourceRow.id,
        title: sourceRow.title,
        authors: JSON.parse(sourceRow.authors_json) as string[],
        year: sourceRow.year,
        venue: sourceRow.venue ?? undefined,
        type: sourceRow.type ?? undefined,
        doi: primaryDoi,
        ...(alternateDois.length ? { alternateDois } : {}),
        url: urlRow?.value,
        abstract: textRow?.text,
        ...(contextRow
          ? { citationContexts: JSON.parse(contextRow.text) as string[] }
          : {}),
        citationCount: sourceRow.citation_count ?? undefined,
        citationProvider: sourceRow.citation_provider ?? undefined,
        citationCollectedAt: sourceRow.citation_collected_at ?? undefined,
        ...(sourceRow.work_key ? { workKey: sourceRow.work_key } : {}),
        ...(sourceRow.variant_of ? { variantOf: sourceRow.variant_of } : {}),
        ...(sourceRow.is_version_of_record != null
          ? { isVersionOfRecord: sourceRow.is_version_of_record === 1 }
          : {}),
        sourceProvider: 'stored',
      };

      const verification: VerificationRecord = {
        identity: verificationRow.identity,
        matchCategory: verificationRow.match_category,
        integrity: JSON.parse(verificationRow.integrity_json) as IntegrityNotice[],
        linkStatus: verificationRow.link_status,
        completeness: JSON.parse(verificationRow.completeness_json) as VerificationRecord['completeness'],
        confidence: verificationRow.confidence,
        provider: verificationRow.provider,
        checkedAt: verificationRow.checked_at,
        evidence: JSON.parse(verificationRow.evidence_json) as Record<string, unknown>,
      };

      const attestation = useAttestations ? getAttestation(db, row.source_id) : null;
      const applied = attestation
        ? applyAttestation(source, verification, attestation)
        : { source, verification };

      item = {
        source: applied.source,
        verification: applied.verification,
        rrfScore: row.rrf_score,
        rank: row.rank,
        selected: row.selected === 1,
        providers: [],
      };
      bySource.set(row.source_id, item);
    }

    item.providers.push({
      provider: row.provider,
      rank: row.provider_rank ?? 0,
      payloadId: row.raw_payload_id ?? undefined,
    });
  }

  return [...bySource.values()].sort((a, b) => a.rank - b.rank);
}

export async function readPayload(
  projectRoot: string,
  row: PayloadRow,
): Promise<string> {
  const absolutePath = path.join(projectRoot, row.path);
  const compressed = await readFile(absolutePath);
  return gunzipSync(compressed).toString('utf8');
}

export function recomputeCitability(
  source: StoredSource,
): ReturnType<typeof citability> {
  return citability(source.verification);
}

function addColumnIfMissing(
  db: DatabaseSync,
  table: string,
  column: string,
  definition: string,
): void {
  const columns = db
    .prepare(`PRAGMA table_info(${table})`)
    .all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function getLatestRun(db: DatabaseSync): RunRow | null {
  const row = db
    .prepare(
      "SELECT * FROM runs WHERE status IN ('ok', 'partial') ORDER BY started_at DESC LIMIT 1",
    )
    .get() as RunRow | undefined;
  return row ?? null;
}

export function runSourceCounts(
  db: DatabaseSync,
  runId: string,
): { identified: number; deduplicated: number } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS identified, COUNT(DISTINCT source_id) AS deduplicated
       FROM run_sources WHERE run_id = ?`,
    )
    .get(runId) as { identified: number; deduplicated: number };
  return {
    identified: Number(row.identified),
    deduplicated: Number(row.deduplicated),
  };
}

/** Latest decision per source, across runs, because screening follows the work. */
export function getCurrentScreening(db: DatabaseSync): Map<string, ScreeningRow> {
  const rows = db
    .prepare(
      `SELECT s.* FROM screening s
       JOIN (
         SELECT source_id, MAX(rowid) AS max_rowid
         FROM screening
         GROUP BY source_id
       ) latest ON s.rowid = latest.max_rowid`,
    )
    .all() as unknown as ScreeningRow[];
  return new Map(rows.map((row) => [row.source_id, row]));
}

export function recordScreeningDecision(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    sourceId: string;
    decision: ScreeningDecision;
    relevance?: ScreeningRelevance;
    reasonCode?: ScreeningReasonCode;
    reason?: string;
    tags?: string[];
    reviewer: string;
  },
): ScreeningRow {
  const row: ScreeningRow = {
    id: randomUUID(),
    run_id: input.runId ?? null,
    source_id: input.sourceId,
    decision: input.decision,
    relevance: input.relevance ?? null,
    reason_code: input.reasonCode ?? null,
    reason: input.reason?.trim() || null,
    tags_json: JSON.stringify(input.tags ?? []),
    reviewer: input.reviewer,
    decided_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO screening
     (id, run_id, source_id, decision, relevance, reason_code, reason, tags_json, reviewer, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.run_id,
    row.source_id,
    row.decision,
    row.relevance,
    row.reason_code,
    row.reason,
    row.tags_json,
    row.reviewer,
    row.decided_at,
  );

  recordAuditEvent(db, {
    runId: row.run_id,
    actor: 'user',
    action: 'screening_decision',
    payload: {
      screeningId: row.id,
      sourceId: row.source_id,
      decision: row.decision,
      relevance: row.relevance,
      reasonCode: row.reason_code,
      reviewer: row.reviewer,
    },
  });

  return row;
}

export function recordScreeningSuggestion(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    sourceId: string;
    suggestedDecision: ScreeningDecision;
    suggestedRelevance?: ScreeningRelevance;
    confidence?: number;
    rationale?: string;
    method: string;
    model?: string;
  },
): ScreeningSuggestionRow {
  const row: ScreeningSuggestionRow = {
    id: randomUUID(),
    run_id: input.runId ?? null,
    source_id: input.sourceId,
    suggested_decision: input.suggestedDecision,
    suggested_relevance: input.suggestedRelevance ?? null,
    confidence: input.confidence ?? null,
    rationale: input.rationale?.trim() || null,
    method: input.method,
    model: input.model ?? null,
    created_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO screening_suggestions
     (id, run_id, source_id, suggested_decision, suggested_relevance, confidence, rationale, method, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.run_id,
    row.source_id,
    row.suggested_decision,
    row.suggested_relevance,
    row.confidence,
    row.rationale,
    row.method,
    row.model,
    row.created_at,
  );

  return row;
}

export function getLatestSuggestions(
  db: DatabaseSync,
  runId: string,
): Map<string, ScreeningSuggestionRow> {
  const rows = db
    .prepare(
      `SELECT s.* FROM screening_suggestions s
       JOIN (
         SELECT source_id, MAX(rowid) AS max_rowid
         FROM screening_suggestions
         WHERE run_id = ?
         GROUP BY source_id
       ) latest ON s.rowid = latest.max_rowid`,
    )
    .all(runId) as unknown as ScreeningSuggestionRow[];
  return new Map(rows.map((row) => [row.source_id, row]));
}

export function recordExtractionValue(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    sourceId: string;
    field: string;
    value: string;
    quote?: string;
    location?: string;
    reviewer: string;
  },
): ExtractionRow {
  const row: ExtractionRow = {
    id: randomUUID(),
    run_id: input.runId ?? null,
    source_id: input.sourceId,
    field: input.field,
    value: input.value.trim(),
    quote: input.quote?.trim() || null,
    location: input.location?.trim() || null,
    reviewer: input.reviewer,
    confirmed_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO extraction
     (id, run_id, source_id, field, value, quote, location, reviewer, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.run_id,
    row.source_id,
    row.field,
    row.value,
    row.quote,
    row.location,
    row.reviewer,
    row.confirmed_at,
  );

  recordAuditEvent(db, {
    runId: row.run_id,
    actor: 'user',
    action: 'extraction_confirmed',
    payload: {
      extractionId: row.id,
      sourceId: row.source_id,
      field: row.field,
      reviewer: row.reviewer,
    },
  });

  return row;
}

export function recordExtractionSuggestion(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    sourceId: string;
    field: string;
    value: string;
    quote?: string;
    location?: string;
    confidence?: number;
    method: string;
    model?: string;
  },
): ExtractionSuggestionRow {
  const row: ExtractionSuggestionRow = {
    id: randomUUID(),
    run_id: input.runId ?? null,
    source_id: input.sourceId,
    field: input.field,
    value: input.value.trim(),
    quote: input.quote?.trim() || null,
    location: input.location?.trim() || null,
    confidence: input.confidence ?? null,
    method: input.method,
    model: input.model ?? null,
    created_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO extraction_suggestions
     (id, run_id, source_id, field, value, quote, location, confidence, method, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.run_id,
    row.source_id,
    row.field,
    row.value,
    row.quote,
    row.location,
    row.confidence,
    row.method,
    row.model,
    row.created_at,
  );

  return row;
}

export function getLatestExtractions(
  db: DatabaseSync,
  runId: string,
): Map<string, ExtractionRow> {
  const rows = db
    .prepare(
      `SELECT e.* FROM extraction e
       JOIN (
         SELECT source_id, field, MAX(rowid) AS max_rowid
         FROM extraction
         GROUP BY source_id, field
       ) latest ON e.rowid = latest.max_rowid`,
    )
    .all() as unknown as ExtractionRow[];

  return new Map(rows.map((row) => [fieldKey(row.source_id, row.field), row]));
}

export function getLatestExtractionSuggestions(
  db: DatabaseSync,
  runId: string,
): Map<string, ExtractionSuggestionRow> {
  const rows = db
    .prepare(
      `SELECT s.* FROM extraction_suggestions s
       JOIN (
         SELECT source_id, field, MAX(rowid) AS max_rowid
         FROM extraction_suggestions
         WHERE run_id = ?
         GROUP BY source_id, field
       ) latest ON s.rowid = latest.max_rowid`,
    )
    .all(runId) as unknown as ExtractionSuggestionRow[];

  return new Map(rows.map((row) => [fieldKey(row.source_id, row.field), row]));
}

export function saveDraft(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    parentId?: string | null;
    mode: string;
    writer: string;
    model?: string;
    markdown: string;
    structured: unknown;
    bundle?: unknown;
    basis: unknown;
  },
): DraftRow {
  const row: DraftRow = {
    id: `draft-${randomUUID().slice(0, 8)}`,
    run_id: input.runId ?? null,
    parent_id: input.parentId ?? null,
    mode: input.mode,
    writer: input.writer,
    model: input.model ?? null,
    markdown: input.markdown,
    structured_json: JSON.stringify(input.structured),
    bundle_json: input.bundle === undefined ? null : JSON.stringify(input.bundle),
    basis_json: JSON.stringify(input.basis),
    created_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO drafts
     (id, run_id, parent_id, mode, writer, model, markdown, structured_json, bundle_json, basis_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.run_id,
    row.parent_id,
    row.mode,
    row.writer,
    row.model,
    row.markdown,
    row.structured_json,
    row.bundle_json,
    row.basis_json,
    row.created_at,
  );

  recordAuditEvent(db, {
    runId: row.run_id,
    actor: input.writer === 'model' ? 'model' : 'user',
    action: 'draft_saved',
    payload: {
      draftId: row.id,
      parentId: row.parent_id,
      mode: row.mode,
      writer: row.writer,
      ...(row.model ? { model: row.model } : {}),
    },
  });

  return row;
}

export function getLatestDraft(
  db: DatabaseSync,
  runId?: string,
): DraftRow | null {
  const row = runId
    ? (db
        .prepare(
          'SELECT * FROM drafts WHERE run_id = ? ORDER BY created_at DESC LIMIT 1',
        )
        .get(runId) as DraftRow | undefined)
    : (db
        .prepare('SELECT * FROM drafts ORDER BY created_at DESC LIMIT 1')
        .get() as DraftRow | undefined);
  return row ?? null;
}

export function getDraft(db: DatabaseSync, id: string): DraftRow | null {
  const row = db.prepare('SELECT * FROM drafts WHERE id = ?').get(id) as
    | DraftRow
    | undefined;
  return row ?? null;
}

export function listRuns(db: DatabaseSync, limit = 20): RunRow[] {
  return db
    .prepare('SELECT * FROM runs ORDER BY started_at DESC LIMIT ?')
    .all(limit) as unknown as RunRow[];
}

export function listDrafts(db: DatabaseSync, runId?: string): DraftRow[] {
  return (runId
    ? db
        .prepare(
          'SELECT * FROM drafts WHERE run_id = ? ORDER BY created_at DESC',
        )
        .all(runId)
    : db
        .prepare('SELECT * FROM drafts ORDER BY created_at DESC')
        .all()) as unknown as DraftRow[];
}

export function recordStance(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    sourceId: string;
    target: string;
    targetHash: string;
    label: ScreeningStance;
    quote?: string;
    rationale?: string;
    reviewer: string;
  },
): StanceRow {
  const row: StanceRow = {
    id: randomUUID(),
    run_id: input.runId ?? null,
    source_id: input.sourceId,
    target: input.target,
    target_hash: input.targetHash,
    label: input.label,
    quote: input.quote?.trim() || null,
    rationale: input.rationale?.trim() || null,
    reviewer: input.reviewer,
    confirmed_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO stances
     (id, run_id, source_id, target, target_hash, label, quote, rationale, reviewer, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.run_id,
    row.source_id,
    row.target,
    row.target_hash,
    row.label,
    row.quote,
    row.rationale,
    row.reviewer,
    row.confirmed_at,
  );

  recordAuditEvent(db, {
    runId: row.run_id,
    actor: 'user',
    action: 'stance_confirmed',
    payload: {
      stanceId: row.id,
      sourceId: row.source_id,
      targetHash: row.target_hash,
      label: row.label,
      reviewer: row.reviewer,
    },
  });

  return row;
}

export function recordStanceSuggestion(
  db: DatabaseSync,
  input: {
    runId?: string | null;
    sourceId: string;
    target: string;
    targetHash: string;
    suggestedLabel: ScreeningStance;
    confidence?: number;
    rationale?: string;
    quote?: string;
    method: string;
    model?: string;
  },
): StanceSuggestionRow {
  const row: StanceSuggestionRow = {
    id: randomUUID(),
    run_id: input.runId ?? null,
    source_id: input.sourceId,
    target: input.target,
    target_hash: input.targetHash,
    suggested_label: input.suggestedLabel,
    confidence: input.confidence ?? null,
    rationale: input.rationale?.trim() || null,
    quote: input.quote?.trim() || null,
    method: input.method,
    model: input.model ?? null,
    created_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO stance_suggestions
     (id, run_id, source_id, target, target_hash, suggested_label, confidence, rationale, quote, method, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.run_id,
    row.source_id,
    row.target,
    row.target_hash,
    row.suggested_label,
    row.confidence,
    row.rationale,
    row.quote,
    row.method,
    row.model,
    row.created_at,
  );

  return row;
}

export function getCurrentStances(
  db: DatabaseSync,
  targetHash: string,
): Map<string, StanceRow> {
  const rows = db
    .prepare(
      `SELECT s.* FROM stances s
       JOIN (
         SELECT source_id, MAX(rowid) AS max_rowid
         FROM stances
         WHERE target_hash = ?
         GROUP BY source_id
       ) latest ON s.rowid = latest.max_rowid`,
    )
    .all(targetHash) as unknown as StanceRow[];
  return new Map(rows.map((row) => [row.source_id, row]));
}

export function getLatestStanceSuggestions(
  db: DatabaseSync,
  runId: string,
  targetHash: string,
): Map<string, StanceSuggestionRow> {
  const rows = db
    .prepare(
      `SELECT s.* FROM stance_suggestions s
       JOIN (
         SELECT source_id, MAX(rowid) AS max_rowid
         FROM stance_suggestions
         WHERE run_id = ? AND target_hash = ?
         GROUP BY source_id
       ) latest ON s.rowid = latest.max_rowid`,
    )
    .all(runId, targetHash) as unknown as StanceSuggestionRow[];
  return new Map(rows.map((row) => [row.source_id, row]));
}

function fieldKey(sourceId: string, field: string): string {
  return `${sourceId}\u0000${field}`;
}
