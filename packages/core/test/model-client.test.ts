import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  chatJson,
  contextTokensFor,
  parseJsonContent,
  type ModelProgress,
} from '../src/model/client.js';

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

type Handler = (
  body: Record<string, unknown>,
  response: ServerResponse,
  request: IncomingMessage,
) => void;

async function mockServer(
  handler: Handler,
  options: { ollama?: boolean } = {},
): Promise<{
  baseUrl: string;
  requests: Array<Record<string, unknown>>;
  paths: string[];
}> {
  const requests: Array<Record<string, unknown>> = [];
  const paths: string[] = [];
  const server = createServer((request, response) => {
    if (request.method === 'GET') {
      if (options.ollama && request.url === '/api/version') {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ version: '0.40.4' }));
      } else {
        response.statusCode = 404;
        response.end('not found');
      }
      return;
    }
    paths.push(request.url ?? '');
    let raw = '';
    request.on('data', (chunk) => {
      raw += chunk;
    });
    request.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      requests.push(body);
      handler(body, response, request);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const address = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${address.port}/v1`, requests, paths };
}

function sse(response: ServerResponse, events: unknown[]): void {
  response.setHeader('Content-Type', 'text/event-stream');
  for (const event of events) {
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  response.end('data: [DONE]\n\n');
}

const delta = (content: string) => ({ choices: [{ delta: { content } }] });

describe('chatJson', () => {
  it('streams content and asks for thinking off by default', async () => {
    const server = await mockServer((_body, response) => {
      sse(response, [
        { choices: [{ delta: { reasoning: 'hmm' } }] },
        delta('{"ok":'),
        delta(' true}'),
      ]);
    });
    const progress: ModelProgress[] = [];

    const result = await chatJson(
      {
        baseUrl: server.baseUrl,
        model: 'mock',
        onProgress: (item) => progress.push(item),
      },
      [],
    );

    expect(result).toEqual({ ok: true });
    expect(server.requests[0]).toMatchObject({
      stream: true,
      reasoning_effort: 'none',
      response_format: { type: 'json_object' },
    });
    expect(progress.map((item) => item.phase)).toEqual([
      'thinking',
      'writing',
      'writing',
    ]);
  });

  it('leaves reasoning on when think is set', async () => {
    const server = await mockServer((_body, response) => {
      sse(response, [delta('{"ok":true}')]);
    });

    await chatJson({ baseUrl: server.baseUrl, model: 'mock', think: true }, []);

    expect(server.requests[0]).not.toHaveProperty('reasoning_effort');
  });

  it('retries without JSON mode when the server rejects it', async () => {
    const server = await mockServer((body, response) => {
      if (body.response_format) {
        response.statusCode = 501;
        response.end(
          JSON.stringify({ error: { message: 'structured output is unavailable' } }),
        );
        return;
      }
      sse(response, [delta('Here it is:\n```json\n{"ok":true}\n```')]);
    });

    const result = await chatJson({ baseUrl: server.baseUrl, model: 'mock' }, []);

    expect(result).toEqual({ ok: true });
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]).not.toHaveProperty('response_format');
  });

  it('retries without the reasoning parameter when the server rejects it', async () => {
    const server = await mockServer((body, response) => {
      if (body.reasoning_effort) {
        response.statusCode = 400;
        response.end(
          JSON.stringify({ error: { message: 'Unrecognized request argument: reasoning_effort' } }),
        );
        return;
      }
      sse(response, [delta('{"ok":true}')]);
    });

    await expect(
      chatJson({ baseUrl: server.baseUrl, model: 'mock' }, []),
    ).resolves.toEqual({ ok: true });
    expect(server.requests[1]).not.toHaveProperty('reasoning_effort');
  });

  it('does not retry other errors', async () => {
    const server = await mockServer((_body, response) => {
      response.statusCode = 500;
      response.end('boom');
    });

    await expect(
      chatJson({ baseUrl: server.baseUrl, model: 'mock' }, []),
    ).rejects.toThrow('Model HTTP 500');
    expect(server.requests).toHaveLength(1);
  });

  it('keeps waiting while a slow model keeps streaming', async () => {
    const server = await mockServer((_body, response) => {
      response.setHeader('Content-Type', 'text/event-stream');
      const parts = ['{"ok"', ':', 'true', '}'];
      let index = 0;
      const timer = setInterval(() => {
        const part = parts[index++];
        if (part === undefined) {
          clearInterval(timer);
          response.end('data: [DONE]\n\n');
          return;
        }
        response.write(`data: ${JSON.stringify(delta(part))}\n\n`);
      }, 60);
    });

    const result = await chatJson(
      { baseUrl: server.baseUrl, model: 'mock', idleTimeoutMs: 150 },
      [],
    );

    expect(result).toEqual({ ok: true });
  });

  it('gives up when the model goes quiet', async () => {
    const server = await mockServer((_body, response) => {
      response.setHeader('Content-Type', 'text/event-stream');
      response.write(`data: ${JSON.stringify(delta('{"ok"'))}\n\n`);
      // never finishes
    });

    await expect(
      chatJson({ baseUrl: server.baseUrl, model: 'mock', idleTimeoutMs: 150 }, []),
    ).rejects.toThrow('sent no output for');
  });

  it('reports a stream error event', async () => {
    const server = await mockServer((_body, response) => {
      sse(response, [{ error: { message: 'model crashed' } }]);
    });

    await expect(
      chatJson({ baseUrl: server.baseUrl, model: 'mock' }, []),
    ).rejects.toThrow('model crashed');
  });
});

describe('chatJson with Ollama', () => {
  const line = (message: Record<string, unknown>, done = false) =>
    `${JSON.stringify({ message: { role: 'assistant', ...message }, done })}\n`;

  it('uses the native API with thinking off and a context window that fits the prompt', async () => {
    const server = await mockServer(
      (_body, response) => {
        response.setHeader('Content-Type', 'application/x-ndjson');
        response.write(line({ thinking: 'hmm', content: '' }));
        response.write(line({ content: '{"ok":' }));
        response.end(line({ content: 'true}' }, true));
      },
      { ollama: true },
    );
    const messages = [{ role: 'user' as const, content: 'x'.repeat(60_000) }];

    const result = await chatJson(
      { baseUrl: server.baseUrl, model: 'qwen3:4b' },
      messages,
    );

    expect(result).toEqual({ ok: true });
    expect(server.paths).toEqual(['/api/chat']);
    expect(server.requests[0]).toMatchObject({
      stream: true,
      think: false,
      format: 'json',
      options: { temperature: 0, num_ctx: 28_672 },
    });
  });

  it('drops think and format when the model does not support them', async () => {
    const server = await mockServer(
      (body, response) => {
        if (body.think !== undefined) {
          response.statusCode = 400;
          response.end(JSON.stringify({ error: '"gemma3:4b" does not support thinking' }));
          return;
        }
        if (body.format) {
          response.statusCode = 501;
          response.end(JSON.stringify({ error: 'structured output is unavailable' }));
          return;
        }
        response.end(line({ content: '{"ok":true}' }, true));
      },
      { ollama: true },
    );

    await expect(
      chatJson({ baseUrl: server.baseUrl, model: 'gemma' }, []),
    ).resolves.toEqual({ ok: true });
    expect(server.requests).toHaveLength(3);
  });

  it('sizes the context window within bounds', () => {
    expect(contextTokensFor([{ role: 'user', content: 'short' }])).toBe(12_288);
    expect(
      contextTokensFor([{ role: 'user', content: 'x'.repeat(1_000_000) }]),
    ).toBe(65_536);
  });
});

describe('parseJsonContent', () => {
  it('extracts JSON wrapped in prose', () => {
    expect(parseJsonContent('Sure! {"a": 1} Hope that helps.')).toEqual({ a: 1 });
  });
});
