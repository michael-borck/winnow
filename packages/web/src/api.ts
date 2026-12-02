export interface RunSummary {
  id: string;
  query: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface DraftSummary {
  id: string;
  runId: string | null;
  parentId: string | null;
  mode: string;
  writer: string;
  model: string | null;
  createdAt: string;
}

export interface StateResponse {
  project: { name: string; root: string };
  run: RunSummary | null;
  runs: RunSummary[];
  counts: null | {
    screening: Record<string, number>;
    evidence: Record<string, number>;
  };
  drafts: DraftSummary[];
  heldCount: number;
}

export interface SourceItem {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  doi: string | null;
  url: string | null;
  abstract: string | null;
  citability: string;
  decision: string | null;
  relevance: string | null;
  reasonCode: string | null;
  reason: string | null;
  reviewer: string | null;
  filterFlags: string[];
  rank: number;
  variantOf?: string | null;
  isVersionOfRecord?: boolean;
  alternateDois?: string[];
  sourceProvider?: string | null;
  type?: string | null;
  /** For a chase run: "cited by X; cites Y". */
  foundVia?: string | null;
  /** True when the indexes cannot check this source, so a reviewer may vouch for it. */
  attestable?: boolean;
  attestation?: { reviewer: string; note: string; at: string; hasText: boolean } | null;
}

export interface ChaseSeedSummary {
  doi?: string;
  label: string;
  title?: string | null;
  backward: { found: number; provider: string | null } | null;
  forward: { found: number; total: number | null; provider: string | null } | null;
  failures: string[];
}

export interface SearchFailure {
  provider: string;
  reason: string;
  message: string;
}

export interface SearchResponse {
  runId: string;
  selectedCount: number;
  citableCount: number;
  failures: SearchFailure[];
  payloadFailures: SearchFailure[];
}

export interface SourcesResponse {
  run: RunSummary;
  counts: Record<string, number>;
  sources: SourceItem[];
  /** Set when the run came from citation searching. */
  chase?: {
    directions: string[];
    baseRun: string | null;
    carried: number;
    seeds: ChaseSeedSummary[];
  } | null;
  /** Included sources with a DOI, usable as citation-search seeds. */
  seedable?: number;
}

export type ChaseProgress =
  | { stage: 'start'; seeds: number; directions: string[]; elapsedMs: number }
  | { stage: 'seed'; done: number; total: number; label: string; elapsedMs: number }
  | { stage: 'verify'; done: number; total: number; elapsedMs: number };

export interface ChaseResponse {
  runId: string;
  kept: number;
  carried: number;
  notKept: number;
  seeds: ChaseSeedSummary[];
  failures: SearchFailure[];
  elapsedMs: number;
}

export interface EvidenceRow {
  source: SourceItem;
  values: Record<string, string>;
  quotes: Record<string, string>;
  suggestions: Record<
    string,
    { value: string; confidence?: number; method?: string; rationale?: string }
  >;
  decision: string;
  relevance: string | null;
  rank: number;
}

export interface EvidenceResponse {
  run: RunSummary;
  fields: string[];
  counts: Record<string, number>;
  rows: EvidenceRow[];
}

export interface DraftDetail extends DraftSummary {
  markdown: string;
  structured: unknown;
}

export interface HeldSentence {
  id: string;
  text: string;
  type: string;
  section: string;
  support?: {
    label: string;
    confidence?: number;
    rationale?: string;
    model?: string;
  };
  override?: {
    action: 'restored' | 'dropped';
    reviewer: string;
    rationale?: string;
    at: string;
  };
}

export interface QueueResponse {
  draft: DraftSummary;
  held: HeldSentence[];
}

export interface ReviewResponse {
  draftId: string;
  kept: number;
  marked: number;
  held: number;
  dropped: number;
  writer?: string;
  warning?: string;
}

let sessionToken = '';

export async function initSession(): Promise<void> {
  const response = await fetch('/api/session');
  if (!response.ok) throw new Error('Cannot reach the local Winnow server');
  const data = (await response.json()) as { token: string };
  sessionToken = data.token;
}

export async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(path, {
    headers: { 'x-winnow-token': sessionToken },
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(data.error ?? `Request failed: ${response.status}`);
  }
  return (await response.json()) as T;
}

export async function apiPost<T>(
  path: string,
  body: unknown,
): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-winnow-token': sessionToken,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(data.error ?? `Request failed: ${response.status}`);
  }
  return (await response.json()) as T;
}

export interface DraftProgress {
  stage: 'draft' | 'support';
  phase: 'waiting' | 'thinking' | 'writing';
  chunks: number;
  elapsedMs: number;
  sources?: number;
  claims?: number;
  sentences?: number;
}

/**
 * POST that reads NDJSON progress events until the final result. The server
 * falls back to a plain JSON reply for requests that finish at once (the
 * template writer, validation errors), so both are handled.
 */
export async function apiPostWithProgress<T, P = DraftProgress>(
  path: string,
  body: unknown,
  onProgress: (progress: P) => void,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson, application/json',
      'x-winnow-token': sessionToken,
    },
    body: JSON.stringify(body),
    signal,
  });
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('application/x-ndjson') || !response.body) {
    const data = (await response.json().catch(() => ({}))) as T & {
      error?: string;
    };
    if (!response.ok) {
      throw new Error(data.error ?? `Request failed: ${response.status}`);
    }
    return data;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line) continue;
      const event = JSON.parse(line) as { type: string; error?: string } & Record<string, unknown>;
      if (event.type === 'progress') onProgress(event as unknown as P);
      else if (event.type === 'error') throw new Error(event.error ?? 'Request failed');
      else if (event.type === 'done') return event as unknown as T;
    }
    if (done) break;
  }
  throw new Error('The server closed the connection before the request finished');
}

/**
 * Fetches an export from the local server and saves it as a file. The server
 * names the file; `fallbackName` is used if it does not.
 */
export async function apiDownload(
  path: string,
  fallbackName: string,
): Promise<void> {
  const response = await fetch(path, {
    headers: { 'x-winnow-token': sessionToken },
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(data.error ?? `Download failed: ${response.status}`);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
