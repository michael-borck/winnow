import { randomUUID } from 'node:crypto';
import type {
  AcademicSource,
  MergedCandidate,
  ProviderFailure,
  RankedSource,
  RetrievalPayload,
  RetrievedCandidate,
  SearchResult,
  VerificationRecord,
} from '../types.js';
import { fetchJson, ProviderError, type FetchLike } from '../retrieval/http.js';
import { mapWork } from '../retrieval/openalex.js';
import {
  fetchCitationCandidates,
  fetchReferenceCandidates,
} from '../retrieval/semanticScholar.js';
import { dedupeCandidates } from './dedupe.js';
import { rankCandidates } from './rank.js';
import { verifySource } from '../verification/cite-sight-adapter.js';
import { isCitable } from '../verification/citability.js';
import { mapLimit } from '../util/async.js';
import { normaliseDoi, normaliseTitle } from '../text/normalise.js';
import { firstAuthorSurname } from '../text/ids.js';

export type ChaseDirection = 'backward' | 'forward';

/** How a source was found: it is cited by the seed, or it cites the seed. */
export interface ChaseLink {
  direction: ChaseDirection;
  seed: string;
}

export interface ChaseSeedReport {
  doi: string;
  label: string;
  title?: string;
  backward?: { found: number; provider: string | null };
  forward?: { found: number; total: number | null; provider: string | null };
  failures: string[];
}

export interface ChaseOptions {
  directions: ChaseDirection[];
  /** New sources to keep after ranking. */
  limit: number;
  /** Citing papers to fetch per seed, most cited first. */
  perSeed?: number;
  mailto?: string;
  openAlexApiKey?: string;
  s2ApiKey?: string;
  /**
   * Sources already in the project to carry into the chase run unchanged, so
   * the run holds the existing corpus plus what chasing found.
   */
  carry?: RankedSource[];
  openAlexBaseUrl?: string;
  s2BaseUrl?: string;
  fetchImpl?: FetchLike;
  verify?: (source: AcademicSource) => Promise<VerificationRecord>;
  /** Called as each seed finishes and as kept sources are verified. */
  onProgress?: (event: ChaseProgress) => void;
  /** Stops the chase between requests; runChase then throws ChaseCancelled. */
  signal?: AbortSignal;
}

export type ChaseProgress =
  | { stage: 'seed'; done: number; total: number; label: string }
  | { stage: 'verify'; done: number; total: number };

export class ChaseCancelled extends Error {
  constructor() {
    super('Chase cancelled');
    this.name = 'ChaseCancelled';
  }
}

export interface ChaseResult extends SearchResult {
  seeds: ChaseSeedReport[];
  /** Keyed by source id in the result. */
  links: Record<string, ChaseLink[]>;
  carried: number;
  /** New sources found but not kept because of the limit. */
  notKept: number;
}

interface OpenAlexSeed {
  id?: string;
  doi?: string | null;
  display_name?: string | null;
  publication_year?: number | null;
  authorships?: Array<{ author?: { display_name?: string | null } | null }>;
  referenced_works?: string[];
  cited_by_count?: number | null;
}

const OPENALEX_BATCH = 50;

export async function runChase(
  seedDois: string[],
  options: ChaseOptions,
): Promise<ChaseResult> {
  const startedAt = new Date().toISOString();
  const openAlex = (options.openAlexBaseUrl ?? 'https://api.openalex.org').replace(/\/+$/, '');
  const perSeed = Math.max(1, Math.min(200, Math.trunc(options.perSeed ?? 50)));
  const http = {
    mailto: options.mailto,
    fetchImpl: options.fetchImpl,
  };
  const payloads: RetrievalPayload[] = [];
  const failures: ProviderFailure[] = [];
  const seeds: ChaseSeedReport[] = [];
  const candidates: RetrievedCandidate[] = [];
  const linksByKey = new Map<string, ChaseLink[]>();
  const seedKeys = new Set<string>();

  const record = (
    provider: string,
    query: string,
    url: string,
    text: string,
  ): string => {
    const payload: RetrievalPayload = {
      id: `payload-${randomUUID()}`,
      provider,
      query,
      url,
      fetchedAt: new Date().toISOString(),
      body: text,
    };
    payloads.push(payload);
    return payload.id;
  };

  const addList = (
    list: RetrievedCandidate[],
    link: ChaseLink,
  ): number => {
    // Rank each list by citation count: a reference list has no order of its
    // own, and a source found from several seeds gains rank from each list.
    const ordered = [...list].sort(
      (a, b) =>
        (b.source.citationCount ?? 0) - (a.source.citationCount ?? 0) ||
        a.source.title.localeCompare(b.source.title),
    );
    let added = 0;
    ordered.forEach((candidate, index) => {
      const key = keyOf(candidate.source);
      if (seedKeys.has(key)) return;
      candidates.push({ ...candidate, providerRank: index + 1 });
      const links = linksByKey.get(key) ?? [];
      if (!links.some((item) => item.direction === link.direction && item.seed === link.seed)) {
        links.push(link);
      }
      linksByKey.set(key, links);
      added += 1;
    });
    return added;
  };

  const cleanSeeds = [...new Set(seedDois.map((doi) => normaliseDoi(doi)).filter(Boolean))];
  for (const doi of cleanSeeds) seedKeys.add(`doi:${doi}`);

  const stopIfCancelled = () => {
    if (options.signal?.aborted) throw new ChaseCancelled();
  };

  for (const doi of cleanSeeds) {
    stopIfCancelled();
    const report: ChaseSeedReport = { doi, label: doi, failures: [] };
    seeds.push(report);

    let seed: OpenAlexSeed | null = null;
    try {
      const url = new URL(`${openAlex}/works/doi:${doi}`);
      url.searchParams.set(
        'select',
        'id,doi,display_name,publication_year,authorships,referenced_works,cited_by_count',
      );
      if (options.mailto) url.searchParams.set('mailto', options.mailto);
      const response = await fetchJson(url.toString(), 'openalex', {
        ...http,
        apiKey: options.openAlexApiKey,
        retries: 2,
      });
      record('openalex', `seed ${doi}`, response.url, response.text);
      seed = response.body as OpenAlexSeed;
      report.title = seed.display_name ?? undefined;
      report.label = seedLabel(seed, doi);
    } catch (error) {
      // A seed OpenAlex does not know is not a provider failure; the
      // Semantic Scholar fallbacks below still run.
      if (isNotFound(error)) report.failures.push('not found in OpenAlex');
      else {
        report.failures.push(`OpenAlex: ${messageOf(error)}`);
        failures.push(failureOf('openalex', error));
      }
    }

    if (options.directions.includes('backward')) {
      const link: ChaseLink = { direction: 'backward', seed: doi };
      const refs = (seed?.referenced_works ?? []).map((id) => id.split('/').pop()!).filter(Boolean);
      let found = 0;
      let provider: string | null = null;
      if (refs.length) {
        provider = 'openalex';
        for (let start = 0; start < refs.length; start += OPENALEX_BATCH) {
          const batch = refs.slice(start, start + OPENALEX_BATCH);
          try {
            const url = new URL(`${openAlex}/works`);
            url.searchParams.set('filter', `openalex:${batch.join('|')}`);
            url.searchParams.set('per-page', String(OPENALEX_BATCH));
            if (options.mailto) url.searchParams.set('mailto', options.mailto);
            const response = await fetchJson(url.toString(), 'openalex', {
              ...http,
              apiKey: options.openAlexApiKey,
            });
            const payloadId = record('openalex', `references of ${doi}`, response.url, response.text);
            found += addList(worksFrom(response.body, payloadId), link);
          } catch (error) {
            report.failures.push(`OpenAlex references: ${messageOf(error)}`);
            failures.push(failureOf('openalex', error));
          }
        }
      } else {
        // OpenAlex has no reference list for many publishers; Semantic
        // Scholar sometimes does.
        try {
          const result = await fetchReferenceCandidates(doi, {
            limit: 1000,
            apiKey: options.s2ApiKey,
            mailto: options.mailto,
            baseUrl: options.s2BaseUrl,
            fetchImpl: options.fetchImpl,
          });
          payloads.push(result.payload);
          if (result.candidates.length) provider = 'semantic_scholar';
          found += addList(result.candidates, link);
        } catch (error) {
          // Not found: the report's backward provider stays null, which says
          // there is no reference list.
          if (!isNotFound(error)) {
            report.failures.push(`Semantic Scholar references: ${messageOf(error)}`);
            failures.push(failureOf('semantic_scholar', error));
          }
        }
      }
      report.backward = { found, provider };
    }

    if (options.directions.includes('forward')) {
      const link: ChaseLink = { direction: 'forward', seed: doi };
      let found = 0;
      let provider: string | null = null;
      let total: number | null = seed?.cited_by_count ?? null;
      const workId = seed?.id?.split('/').pop();
      if (workId) {
        try {
          const url = new URL(`${openAlex}/works`);
          url.searchParams.set('filter', `cites:${workId}`);
          url.searchParams.set('sort', 'cited_by_count:desc');
          url.searchParams.set('per-page', String(perSeed));
          if (options.mailto) url.searchParams.set('mailto', options.mailto);
          const response = await fetchJson(url.toString(), 'openalex', {
            ...http,
            apiKey: options.openAlexApiKey,
          });
          const payloadId = record('openalex', `citations of ${doi}`, response.url, response.text);
          const count = (response.body as { meta?: { count?: number } }).meta?.count;
          if (typeof count === 'number') total = count;
          provider = 'openalex';
          found += addList(worksFrom(response.body, payloadId), link);
        } catch (error) {
          report.failures.push(`OpenAlex citations: ${messageOf(error)}`);
          failures.push(failureOf('openalex', error));
        }
      } else {
        try {
          const result = await fetchCitationCandidates(doi, {
            limit: perSeed,
            apiKey: options.s2ApiKey,
            mailto: options.mailto,
            baseUrl: options.s2BaseUrl,
            fetchImpl: options.fetchImpl,
          });
          payloads.push(result.payload);
          provider = 'semantic_scholar';
          found += addList(result.candidates, link);
        } catch (error) {
          if (isNotFound(error)) report.failures.push('not found in Semantic Scholar');
          else {
            report.failures.push(`Semantic Scholar citations: ${messageOf(error)}`);
            failures.push(failureOf('semantic_scholar', error));
          }
        }
      }
      report.forward = { found, total, provider };
    }
    options.onProgress?.({
      stage: 'seed',
      done: seeds.length,
      total: cleanSeeds.length,
      label: report.label,
    });
  }

  const carry = options.carry ?? [];
  const carriedKeys = new Set(carry.flatMap((item) => keysOf(item.source)));
  const merged = dedupeCandidates(candidates);
  const fresh = merged.filter(
    (candidate) => !keysOf(candidate.source).some((key) => carriedKeys.has(key)),
  );

  // Verify only what can be kept: a few seeds can return hundreds of
  // references, and each verification is a Crossref lookup.
  const ordered = [...fresh].sort(
    (a, b) =>
      fusedScore(b) - fusedScore(a) ||
      (b.source.citationCount ?? 0) - (a.source.citationCount ?? 0) ||
      a.source.title.localeCompare(b.source.title),
  );
  const limit = Math.max(0, Math.trunc(options.limit));
  const kept = ordered.slice(0, limit);
  const verify =
    options.verify ??
    ((source: AcademicSource) =>
      verifySource(source, { mailto: options.mailto, checkLinks: false }));
  stopIfCancelled();
  let verifiedCount = 0;
  options.onProgress?.({ stage: 'verify', done: 0, total: kept.length });
  const verified = await mapLimit(kept, 4, async (candidate) => {
    stopIfCancelled();
    const record = await verify(candidate.source);
    verifiedCount += 1;
    options.onProgress?.({ stage: 'verify', done: verifiedCount, total: kept.length });
    return [candidate.source.id, record] as const;
  });
  stopIfCancelled();
  const ranked = rankCandidates(kept, new Map(verified), { limit });

  const sources: RankedSource[] = [
    ...carry.map((item, index) => ({
      ...item,
      rank: index + 1,
      selected: true,
    })),
    ...ranked.map((item) => ({ ...item, rank: item.rank + carry.length })),
  ];

  const links: Record<string, ChaseLink[]> = {};
  for (const item of sources) {
    const found = keysOf(item.source).flatMap((key) => linksByKey.get(key) ?? []);
    const unique = found.filter(
      (link, index) =>
        found.findIndex((other) => other.direction === link.direction && other.seed === link.seed) === index,
    );
    if (unique.length) links[item.source.id] = unique;
  }

  const selected = sources.filter((item) => item.selected);
  const directionLabel =
    options.directions.length === 2 ? 'backward and forward' : options.directions[0];
  const seedText =
    cleanSeeds.length <= 2 ? cleanSeeds.join(', ') : `${cleanSeeds.length} seeds`;

  return {
    runId: makeRunId(),
    query: `chase ${directionLabel} from ${seedText}`,
    startedAt,
    finishedAt: new Date().toISOString(),
    retrieved: candidates.length,
    unique: fresh.length,
    selectedCount: selected.length,
    citableCount: selected.filter((item) => isCitable(item.citability)).length,
    sources,
    failures,
    payloads,
    seeds,
    links,
    carried: carry.length,
    notKept: Math.max(0, fresh.length - kept.length),
  };
}

/** "cited by Smith 2022; cites Jones 2020" for a source's links. */
export function describeChaseLinks(
  links: ChaseLink[] | undefined,
  seeds: ChaseSeedReport[],
): string {
  if (!links?.length) return '';
  const label = (doi: string) => seeds.find((seed) => seed.doi === doi)?.label ?? doi;
  return links
    .map((link) =>
      link.direction === 'backward'
        ? `cited by ${label(link.seed)}`
        : `cites ${label(link.seed)}`,
    )
    .join('; ');
}

function worksFrom(body: unknown, payloadId: string): RetrievedCandidate[] {
  const results = (body as { results?: unknown[] }).results ?? [];
  const list: RetrievedCandidate[] = [];
  results.forEach((work, index) => {
    const source = mapWork(work as Parameters<typeof mapWork>[0]);
    if (!source) return;
    list.push({ source, provider: 'openalex', providerRank: index + 1, payloadId });
  });
  return list;
}

function fusedScore(candidate: MergedCandidate): number {
  return candidate.providers.reduce((total, item) => total + 1 / (60 + item.rank), 0);
}

function keyOf(source: AcademicSource): string {
  return source.doi
    ? `doi:${normaliseDoi(source.doi)}`
    : `title:${normaliseTitle(source.title)}|${source.year ?? ''}`;
}

function keysOf(source: AcademicSource): string[] {
  const keys = new Set<string>([keyOf(source), `title:${normaliseTitle(source.title)}|${source.year ?? ''}`]);
  for (const doi of [source.doi, ...(source.alternateDois ?? [])]) {
    if (doi) keys.add(`doi:${normaliseDoi(doi)}`);
  }
  return [...keys];
}

function seedLabel(seed: OpenAlexSeed, doi: string): string {
  const authors = (seed.authorships ?? [])
    .map((item) => item.author?.display_name?.trim() ?? '')
    .filter(Boolean);
  if (!authors.length) return seed.display_name?.slice(0, 60) ?? doi;
  const surname = firstAuthorSurname(authors[0]) || authors[0]!;
  const lead = authors.length > 2 ? `${surname} et al.` : authors.length === 2
    ? `${surname} and ${firstAuthorSurname(authors[1]) || authors[1]}`
    : surname;
  return `${lead} (${seed.publication_year ?? 'n.d.'})`;
}

function isNotFound(error: unknown): boolean {
  return error instanceof ProviderError && /HTTP 404\b/.test(error.message);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failureOf(provider: string, error: unknown): ProviderFailure {
  return {
    provider,
    reason: error instanceof ProviderError ? error.reason : 'network',
    message: messageOf(error),
  };
}

function makeRunId(): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `run-${stamp}-${randomUUID().slice(0, 6)}`;
}
