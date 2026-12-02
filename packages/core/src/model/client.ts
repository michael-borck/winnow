export interface ModelProgress {
  /** 'thinking' while a reasoning model streams hidden reasoning. */
  phase: 'thinking' | 'writing';
  /** Streamed chunks received so far, a rough token count. */
  chunks: number;
  elapsedMs: number;
}

export interface ModelClientOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  /**
   * Give up when the model sends nothing for this long. Streaming resets the
   * clock on every chunk, so a slow model that keeps producing output is not
   * cut off. Default 90 seconds.
   */
  idleTimeoutMs?: number;
  /** Hard cap on one request, however steadily it streams. Default 30 minutes. */
  timeoutMs?: number;
  /**
   * Allow hidden reasoning ("thinking") on models that support it. Off by
   * default: on small local models it can take minutes and crowd out the
   * answer, and every drafted sentence is checked deterministically anyway.
   */
  think?: boolean;
  /**
   * Context window to request from Ollama. Default: sized to fit the prompt.
   * Ollama's OpenAI-compatible endpoint ignores this and silently truncates
   * long prompts to the model's default window, so Ollama is called through
   * its native /api/chat endpoint instead.
   */
  contextTokens?: number;
  /**
   * JSON schema for the answer. Ollama enforces it as structured output; other
   * endpoints get plain JSON mode and the caller validates the shape.
   */
  schema?: Record<string, unknown>;
  onProgress?: (progress: ModelProgress) => void;
  /** Cancels the request, for example when the user closes the page. */
  signal?: AbortSignal;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  maxResponseBytes?: number;
}

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export class ModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelError';
  }
}

export const DEFAULT_MODEL_IDLE_TIMEOUT_MS = 90_000;
export const DEFAULT_MODEL_TIMEOUT_MS = 30 * 60_000;

type OptionalParam = 'response_format' | 'reasoning_effort';

export async function chatJson(
  options: ModelClientOptions,
  messages: ChatMessage[],
): Promise<unknown> {
  const api = await detectApi(options);
  const url =
    api.kind === 'ollama'
      ? `${api.root}/api/chat`
      : `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const dropped = new Set<OptionalParam>();

  // A server may reject JSON mode (Ollama returns 501 for some models) or the
  // reasoning parameter (some OpenAI-compatible servers). Retry without the
  // parameter it named; the JSON parser below copes with plain or fenced JSON.
  for (;;) {
    const result = await requestOnce(options, api, url, messages, dropped);
    if (result.ok) return parseJsonContent(result.content);

    const param = rejectedParam(result.status, result.text, dropped);
    if (!param) {
      throw new ModelError(
        `Model HTTP ${result.status} at ${url}: ${result.text.slice(0, 500)}`,
      );
    }
    dropped.add(param);
  }
}

type RequestResult =
  | { ok: true; content: string }
  | { ok: false; status: number; text: string };

async function requestOnce(
  options: ModelClientOptions,
  api: ModelApi,
  url: string,
  messages: ChatMessage[],
  dropped: Set<OptionalParam>,
): Promise<RequestResult> {
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_MODEL_IDLE_TIMEOUT_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS;
  const fetchImpl =
    options.fetchImpl ?? ((input, init) => fetch(input, init));
  const maxResponseBytes = options.maxResponseBytes ?? 5 * 1024 * 1024;

  const body =
    api.kind === 'ollama'
      ? ollamaBody(options, messages, dropped)
      : openAiBody(options, messages, dropped);

  if (options.signal?.aborted) throw new ModelError('Model request cancelled');
  const controller = new AbortController();
  const startedAt = Date.now();
  let abortReason: 'idle' | 'total' | 'cancelled' | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      abortReason = 'idle';
      controller.abort();
    }, idleTimeoutMs);
  };
  const totalTimer = setTimeout(() => {
    abortReason = 'total';
    controller.abort();
  }, timeoutMs);

  const cancel = () => {
    abortReason = 'cancelled';
    controller.abort();
  };
  options.signal?.addEventListener('abort', cancel, { once: true });

  const timeoutError = () =>
    new ModelError(
      abortReason === 'cancelled'
        ? 'Model request cancelled'
        : abortReason === 'total'
        ? `Model ${options.model} did not finish within ${Math.round(timeoutMs / 1000)}s at ${url}`
        : `Model ${options.model} sent no output for ${Math.round(idleTimeoutMs / 1000)}s at ${url}. ` +
            'Try a smaller model, or raise the limit with --model-timeout or WINNOW_MODEL_TIMEOUT.',
    );

  resetIdle();
  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          ...(options.apiKey
            ? { Authorization: `Bearer ${options.apiKey}` }
            : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (abortReason) throw timeoutError();
      throw new ModelError(
        `Cannot reach model at ${url}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return { ok: false, status: response.status, text };
    }

    const contentType = response.headers.get('content-type') ?? '';
    try {
      const streamOptions = {
        maxResponseBytes,
        url,
        startedAt,
        onChunk: resetIdle,
        onProgress: options.onProgress,
      };
      const content =
        api.kind === 'ollama'
          ? await readStream(response, streamOptions, 'ndjson')
          : contentType.includes('text/event-stream')
        ? await readStream(response, {
            maxResponseBytes,
            url,
            startedAt,
            onChunk: resetIdle,
            onProgress: options.onProgress,
          }, 'sse')
        : await readJsonBody(response, maxResponseBytes, url);
      return { ok: true, content };
    } catch (error) {
      if (abortReason) throw timeoutError();
      throw error;
    }
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    clearTimeout(totalTimer);
    options.signal?.removeEventListener('abort', cancel);
  }
}

function rejectedParam(
  status: number,
  text: string,
  dropped: Set<OptionalParam>,
): OptionalParam | null {
  if (![400, 404, 422, 501].includes(status)) return null;
  if (
    !dropped.has('response_format') &&
    /response_format|structured output|json[_ ]?(object|mode)/i.test(text)
  ) {
    return 'response_format';
  }
  if (!dropped.has('reasoning_effort') && /reasoning|think/i.test(text)) {
    return 'reasoning_effort';
  }
  return null;
}

async function readJsonBody(
  response: Response,
  maxResponseBytes: number,
  url: string,
): Promise<string> {
  const text = await response.text();
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > maxResponseBytes) {
    throw new ModelError(
      `Model response is too large: ${bytes} bytes at ${url}; the cap is ${maxResponseBytes}`,
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new ModelError(
      `Model response was not JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const content = (body as { choices?: Array<{ message?: { content?: unknown } }> })
    .choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new ModelError('Model response had no message content');
  }
  return content;
}

async function readStream(
  response: Response,
  options: {
    maxResponseBytes: number;
    url: string;
    startedAt: number;
    onChunk: () => void;
    onProgress?: (progress: ModelProgress) => void;
  },
  framing: 'sse' | 'ndjson',
): Promise<string> {
  if (!response.body) {
    throw new ModelError('Model response had no body');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let bytes = 0;
  let chunks = 0;

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    let data: string;
    if (framing === 'ndjson') {
      data = trimmed;
    } else {
      if (!trimmed.startsWith('data:')) return;
      data = trimmed.slice(5).trim();
    }
    if (!data || data === '[DONE]') return;

    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      throw new ModelError(`Model stream sent invalid JSON: ${data.slice(0, 200)}`);
    }
    const record = event as {
      error?: { message?: string } | string;
      message?: { content?: unknown; thinking?: unknown };
      choices?: Array<{
        delta?: {
          content?: unknown;
          reasoning?: unknown;
          reasoning_content?: unknown;
        };
      }>;
    };
    if (record.error) {
      const message =
        typeof record.error === 'string'
          ? record.error
          : (record.error.message ?? JSON.stringify(record.error));
      throw new ModelError(`Model stream error: ${message}`);
    }

    const delta = record.message
      ? { content: record.message.content, reasoning: record.message.thinking }
      : record.choices?.[0]?.delta;
    if (!delta) return;
    let phase: ModelProgress['phase'] | null = null;
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      phase = 'writing';
    } else if (
      (typeof delta.reasoning === 'string' && delta.reasoning) ||
      (typeof delta.reasoning_content === 'string' && delta.reasoning_content)
    ) {
      phase = 'thinking';
    }
    if (phase) {
      chunks += 1;
      options.onProgress?.({
        phase,
        chunks,
        elapsedMs: Date.now() - options.startedAt,
      });
    }
  };

  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    options.onChunk();
    bytes += chunk.byteLength;
    if (bytes > options.maxResponseBytes) {
      throw new ModelError(
        `Model response is too large: over ${options.maxResponseBytes} bytes at ${options.url}`,
      );
    }
    buffer += decoder.decode(chunk, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      handleLine(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer) handleLine(buffer);

  if (!content.trim()) {
    throw new ModelError('Model response had no message content');
  }
  return content;
}

type ModelApi = { kind: 'openai' } | { kind: 'ollama'; root: string };

const apiCache = new Map<string, ModelApi>();

/**
 * Ollama serves an OpenAI-compatible API under /v1 and its own API at the
 * root. Prefer the native API for a local Ollama so the context window can be
 * set; otherwise long prompts are cut to the model default without warning.
 */
async function detectApi(options: ModelClientOptions): Promise<ModelApi> {
  const base = options.baseUrl.replace(/\/+$/, '');
  if (!/\/v1$/.test(base) || !isLocalUrl(base)) return { kind: 'openai' };
  const cached = apiCache.get(base);
  if (cached) return cached;

  const root = base.replace(/\/v1$/, '');
  const fetchImpl =
    options.fetchImpl ?? ((input, init) => fetch(input, init));
  let api: ModelApi = { kind: 'openai' };
  try {
    const response = await fetchImpl(`${root}/api/version`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (response.ok) {
      const body = (await response.json()) as { version?: unknown };
      if (typeof body.version === 'string') api = { kind: 'ollama', root };
    }
  } catch {
    // Not Ollama, or not reachable; the chat request reports the real error.
  }
  apiCache.set(base, api);
  return api;
}

function isLocalUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname;
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '[::1]' ||
      host === '::1' ||
      host.endsWith('.local')
    );
  } catch {
    return false;
  }
}

function openAiBody(
  options: ModelClientOptions,
  messages: ChatMessage[],
  dropped: Set<OptionalParam>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: options.model,
    messages,
    temperature: 0,
    stream: true,
  };
  if (!dropped.has('response_format')) {
    body.response_format = { type: 'json_object' };
  }
  if (!options.think && !dropped.has('reasoning_effort')) {
    body.reasoning_effort = 'none';
  }
  return body;
}

/** Room for the model's answer on top of the prompt. */
const OUTPUT_TOKEN_BUDGET = 8_192;
const MIN_CONTEXT_TOKENS = 8_192;
const MAX_CONTEXT_TOKENS = 65_536;

export function contextTokensFor(messages: ChatMessage[]): number {
  // About three characters per token for JSON-heavy English; err high.
  const chars = messages.reduce((total, item) => total + item.content.length, 0);
  const needed = Math.ceil(chars / 3) + OUTPUT_TOKEN_BUDGET;
  const rounded = Math.ceil(needed / 4_096) * 4_096;
  return Math.min(MAX_CONTEXT_TOKENS, Math.max(MIN_CONTEXT_TOKENS, rounded));
}

function ollamaBody(
  options: ModelClientOptions,
  messages: ChatMessage[],
  dropped: Set<OptionalParam>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: options.model,
    messages,
    stream: true,
    options: {
      temperature: 0,
      num_ctx: options.contextTokens ?? contextTokensFor(messages),
    },
  };
  if (!dropped.has('response_format')) body.format = options.schema ?? 'json';
  if (!dropped.has('reasoning_effort')) body.think = options.think === true;
  return body;
}

export function parseJsonContent(content: string): unknown {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const raw = fenced?.[1]?.trim() ?? trimmed;

  try {
    return JSON.parse(raw);
  } catch (error) {
    // Some models wrap JSON in prose when JSON mode is unavailable.
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        // fall through to the original error
      }
    }
    throw new ModelError(
      `Model did not return valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
