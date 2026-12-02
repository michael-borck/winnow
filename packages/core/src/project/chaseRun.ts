import type { DatabaseSync } from 'node:sqlite';
import type { RankedSource } from '../types.js';
import type { ChaseDirection, ChaseLink, ChaseResult, ChaseSeedReport } from '../pipeline/chase.js';
import { describeChaseLinks } from '../pipeline/chase.js';
import { citability } from '../verification/citability.js';
import { loadScreeningState } from '../screening/screening.js';
import { hashSnapshot, snapshotForRankedSources } from '../replay.js';
import {
  createRun,
  finishRun,
  loadRunSources,
  recordAuditEvent,
  savePayload,
  saveRunSources,
  type RunRow,
} from './db.js';

/**
 * A run's sources with a current include decision, as the providers recorded
 * them. Attestations are left out so carrying a source into a chase run does
 * not write a reviewer's attestation into its provider record.
 */
export function includedSources(db: DatabaseSync, runId: string): RankedSource[] {
  const decisions = new Map(
    loadScreeningState(db, runId, { all: true }).sources.map((item) => [
      item.source.id,
      item.decision,
    ]),
  );
  return loadRunSources(db, runId, { attestations: false })
    .filter((item) => decisions.get(item.source.id) === 'include')
    .map((item) => ({ ...item, citability: citability(item.verification) }));
}

export interface SaveChaseRunInput {
  directions: ChaseDirection[];
  baseRunId: string | null;
  limit: number;
  perSeed: number;
  mailto?: string;
  openAlexKeyConfigured: boolean;
  s2KeyConfigured: boolean;
}

export interface SavedChaseRun {
  runId: string;
  kept: number;
  payloadFailures: Array<{ provider: string; reason: string; message: string }>;
}

/** Store a chase result as a run, with its seeds and links in the run config. */
export async function saveChaseRun(
  project: { db: DatabaseSync; root: string },
  result: ChaseResult,
  input: SaveChaseRunInput,
): Promise<SavedChaseRun> {
  const { db } = project;
  const snapshot = snapshotForRankedSources(result.runId, result.query, result.sources);
  createRun(db, {
    id: result.runId,
    query: result.query,
    config: {
      polarity: 'chase',
      chase: {
        directions: input.directions,
        baseRun: input.baseRunId,
        carried: result.carried,
        seeds: result.seeds,
        links: result.links,
        perSeed: input.perSeed,
      },
      limit: input.limit,
      mailto: input.mailto ?? null,
      openAlexKeyConfigured: input.openAlexKeyConfigured,
      s2KeyConfigured: input.s2KeyConfigured,
    },
  });

  const payloadFailures: SavedChaseRun['payloadFailures'] = [];
  for (const payload of result.payloads) {
    try {
      await savePayload(db, project.root, result.runId, payload);
    } catch (error) {
      payloadFailures.push({
        provider: payload.provider,
        reason: 'unknown',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  saveRunSources(db, result.runId, result.query, result.sources);
  const failed = result.failures.length > 0 || payloadFailures.length > 0;
  finishRun(db, result.runId, {
    outputSha256: hashSnapshot(snapshot),
    stages: { retrieve: failed ? 'partial' : 'ok', verify: 'ok', rank: 'ok' },
    componentHealth: { failed, failures: [...result.failures, ...payloadFailures] },
  });

  const kept = result.sources.length - result.carried;
  recordAuditEvent(db, {
    runId: result.runId,
    actor: 'system',
    action: 'chase',
    payload: {
      directions: input.directions,
      seeds: result.seeds.map((seed) => seed.doi),
      carried: result.carried,
      kept,
      notKept: result.notKept,
      failures: result.failures,
    },
  });

  return { runId: result.runId, kept, payloadFailures };
}

export interface ChaseRunInfo {
  directions: ChaseDirection[];
  baseRun: string | null;
  carried: number;
  seeds: ChaseSeedReport[];
  /** Source id to "cited by X; cites Y". */
  foundVia: Map<string, string>;
}

/** Seeds and how each source was found, for a run saved by saveChaseRun. */
export function chaseRunInfo(run: Pick<RunRow, 'config_json'>): ChaseRunInfo | null {
  let config: { polarity?: string; chase?: Record<string, unknown> };
  try {
    config = JSON.parse(run.config_json) as typeof config;
  } catch {
    return null;
  }
  if (config.polarity !== 'chase' || !config.chase) return null;
  const chase = config.chase as {
    directions?: ChaseDirection[];
    baseRun?: string | null;
    carried?: number;
    seeds?: ChaseSeedReport[];
    links?: Record<string, ChaseLink[]>;
  };
  const seeds = chase.seeds ?? [];
  const foundVia = new Map<string, string>();
  for (const [id, links] of Object.entries(chase.links ?? {})) {
    const text = describeChaseLinks(links, seeds);
    if (text) foundVia.set(id, text);
  }
  return {
    directions: chase.directions ?? [],
    baseRun: chase.baseRun ?? null,
    carried: chase.carried ?? 0,
    seeds,
    foundVia,
  };
}
