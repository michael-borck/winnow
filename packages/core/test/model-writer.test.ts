import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { EvidenceBundle } from '../src/drafting/drafting.js';
import { checkDraft } from '../src/drafting/drafting.js';
import {
  buildModelMessages,
  generateModelDraft,
  parseModelDraft,
} from '../src/model/writer.js';
import { ModelError, chatJson } from '../src/model/client.js';

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function bundle(): EvidenceBundle {
  return {
    runId: 'run-model-1',
    query: 'retrieval',
    fields: ['finding'],
    counts: { included: 1, withEvidence: 1, claims: 1 },
    claims: [
      {
        id: 'claim-1',
        sourceId: 'doi:10.1/a',
        sourceTitle: 'A study',
        authors: ['Lovelace, Ada'],
        year: 2024,
        citability: 'citable',
        integrity: ['none_found'],
        field: 'finding',
        value: 'Retrieval improves accuracy.',
        quote: 'The results show that retrieval improves accuracy.',
      },
    ],
    sources: [
      {
        id: 'doi:10.1/a',
        title: 'A study',
        authors: ['Lovelace, Ada'],
        year: 2024,
        citability: 'citable',
        integrity: ['none_found'],
        rank: 1,
        fields: ['finding'],
        abstract: 'The results show that retrieval improves accuracy.',
      },
    ],
    unquoted: [],
  };
}

async function mockModel(content: unknown): Promise<{
  baseUrl: string;
  lastRequest: () => unknown;
}> {
  let lastRequest: unknown;
  const server = createServer((request, response) => {
    if (request.method === 'GET') {
      response.statusCode = 404;
      response.end();
      return;
    }
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      lastRequest = JSON.parse(body);
      response.setHeader('Content-Type', 'application/json');
      response.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  typeof content === 'string'
                    ? content
                    : JSON.stringify(content),
              },
            },
          ],
        }),
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    lastRequest: () => lastRequest,
  };
}

async function mockRawModel(body: string): Promise<{ baseUrl: string }> {
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const address = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

const validDraft = {
  title: 'A model review',
  sentences: [
    {
      text: 'This review uses confirmed evidence.',
      type: 'framing',
      section: 'Overview',
      citations: [],
      quotes: [],
    },
    {
      text: 'The review includes 1 source.',
      type: 'coverage',
      section: 'Overview',
      citations: [],
      quotes: [],
      coverage: { included: 1 },
    },
    {
      text: '{{cite:doi:10.1/a}} The results show that retrieval improves accuracy.',
      type: 'evidence',
      section: 'Finding',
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

describe('model writer', () => {
  it('sends only the bundle and parses a valid draft', async () => {
    const model = await mockModel(validDraft);
    const evidence = bundle();
    const draft = await generateModelDraft(evidence, {
      baseUrl: model.baseUrl,
      model: 'mock-model',
      mode: 'review',
    });

    expect(draft.writer).toBe('model');
    expect(draft.model).toBe('mock-model');
    expect(draft.title).toBe('A model review');
    expect(draft.sentences).toHaveLength(3);

    const request = model.lastRequest() as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(request.model).toBe('mock-model');
    const user = request.messages.find((message) => message.role === 'user');
    expect(user?.content).toContain('claim-1');
    expect(user?.content).toContain('doi:10.1/a');
    expect(user?.content).toContain('Retrieval improves accuracy.');
    expect(user?.content).not.toContain('SECRET');

    const checked = checkDraft(evidence, draft);
    expect(checked.sentences.every((item) => item.status === 'kept')).toBe(true);
  });

  it('rejects malformed JSON and unknown sentence types', async () => {
    const badJson = await mockModel('not json');
    await expect(
      generateModelDraft(bundle(), {
        baseUrl: badJson.baseUrl,
        model: 'mock',
        mode: 'review',
      }),
    ).rejects.toBeInstanceOf(ModelError);

    const badType = await mockModel({
      title: 'Bad',
      sentences: [
        {
          text: 'A sentence.',
          type: 'opinion',
          section: 'X',
          citations: [],
          quotes: [],
        },
      ],
    });
    const evidence = bundle();
    const badTypeDraft = await generateModelDraft(evidence, {
      baseUrl: badType.baseUrl,
      model: 'mock',
      mode: 'review',
    });
    expect(badTypeDraft.sentences[0]?.type).toBe('evidence');
    expect(checkDraft(evidence, badTypeDraft).sentences[0]?.status).toBe(
      'dropped',
    );
  });

  it('drops a model sentence whose quote is not in the source text', () => {
    const draft = parseModelDraft(
      {
        title: 'Bad quote',
        sentences: [
          {
            text: '{{cite:doi:10.1/a}} A fabricated quotation.',
            type: 'evidence',
            section: 'Finding',
            citations: ['doi:10.1/a'],
            quotes: [
              {
                sourceId: 'doi:10.1/a',
                quote: 'This sentence is not in the abstract.',
              },
            ],
          },
        ],
      },
      bundle(),
      { baseUrl: 'http://localhost:1', model: 'mock', mode: 'review' },
    );

    const checked = checkDraft(bundle(), draft).sentences[0]!;
    expect(checked.status).toBe('dropped');
    expect(checked.checks.find((item) => item.check.startsWith('3.'))?.ok).toBe(
      false,
    );
  });

  it('includes stance counts in an argument prompt', () => {
    const evidence = bundle();
    evidence.sources[0]!.stance = 'opposes';
    evidence.sources[0]!.stanceConfirmed = true;
    const messages = buildModelMessages(evidence, {
      baseUrl: 'http://localhost:1',
      model: 'mock',
      mode: 'argue',
      thesis: 'Retrieval improves accuracy.',
    });
    expect(messages[1]?.content).toContain('"opposes":1');
    expect(messages[1]?.content).toContain('Thesis: Retrieval improves accuracy.');
    expect(messages[1]?.content).toContain('"label":"Lovelace, 2024"');
    expect(messages[1]?.content).toContain('"section":"Counter-evidence"');
    expect(messages[0]?.content).toContain('never Supporting evidence');
    expect(messages[0]?.content).toContain('Do not repeat the evidence back.');
  });

  it('rejects a model response larger than the cap', async () => {
    const { baseUrl } = await mockRawModel(
      JSON.stringify({
        choices: [{ message: { content: 'x'.repeat(1000) } }],
      }),
    );

    await expect(
      chatJson(
        { baseUrl, model: 'mock', maxResponseBytes: 10 },
        [],
      ),
    ).rejects.toThrow('too large');
  });
});

describe('claim id citations', () => {
  it('maps a cited claim id to its source', () => {
    const evidence = bundle();
    const draft = parseModelDraft(
      {
        sentences: [
          {
            text: 'Retrieval improves accuracy. {{cite:claim-1}}',
            type: 'evidence',
            section: 'Evidence',
            citations: ['claim-1'],
            quotes: [
              {
                sourceId: 'claim-1',
                quote: 'The results show that retrieval improves accuracy.',
              },
            ],
          },
        ],
      },
      evidence,
      { baseUrl: 'http://localhost:1', model: 'mock', mode: 'review' },
    );

    const sentence = draft.sentences[0]!;
    expect(sentence.text).toContain('{{cite:doi:10.1/a}}');
    expect(sentence.citations).toEqual(['doi:10.1/a']);
    expect(sentence.quotes[0]?.sourceId).toBe('doi:10.1/a');
    expect(checkDraft(evidence, draft).sentences[0]?.status).toBe('kept');
  });
});

describe('citation tokens', () => {
  it('adds a missing token to a cited evidence sentence', () => {
    const evidence = bundle();
    const draft = parseModelDraft(
      {
        sentences: [
          {
            text: 'Retrieval improves accuracy.',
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
      },
      evidence,
      { baseUrl: 'http://localhost:1', model: 'mock', mode: 'review' },
    );

    expect(draft.sentences[0]?.text).toBe(
      'Retrieval improves accuracy {{cite:doi:10.1/a}}.',
    );
    expect(checkDraft(evidence, draft).sentences[0]?.status).toBe('kept');
  });

  it('checks a cited coverage sentence as evidence', () => {
    const evidence = bundle();
    const draft = parseModelDraft(
      {
        sentences: [
          {
            text: 'Retrieval improves accuracy.',
            type: 'coverage',
            section: 'Evidence',
            citations: ['doi:10.1/a'],
            quotes: [
              {
                sourceId: 'doi:10.1/a',
                quote: 'The results show that retrieval improves accuracy.',
              },
            ],
            coverage: { included: 1 },
          },
        ],
      },
      evidence,
      { baseUrl: 'http://localhost:1', model: 'mock', mode: 'review' },
    );

    expect(draft.sentences[0]?.type).toBe('evidence');
    expect(draft.sentences[0]?.text).toContain('{{cite:doi:10.1/a}}');
  });
});

describe('plain-string quotes', () => {
  it('attributes a quote given as a string to the claim it copies', () => {
    const evidence = bundle();
    const draft = parseModelDraft(
      {
        sentences: [
          {
            text: 'Retrieval improves accuracy {{cite:doi:10.1/a}}.',
            type: 'evidence',
            section: 'Evidence',
            citations: ['doi:10.1/a'],
            quotes: ['The results show that retrieval improves accuracy.'],
          },
        ],
      },
      evidence,
      { baseUrl: 'http://localhost:1', model: 'mock', mode: 'review' },
    );

    expect(draft.sentences[0]?.quotes).toEqual([
      {
        sourceId: 'doi:10.1/a',
        quote: 'The results show that retrieval improves accuracy.',
      },
    ]);
    expect(checkDraft(evidence, draft).sentences[0]?.status).toBe('kept');
  });

  it('rejects a string quote it cannot attribute', () => {
    expect(() =>
      parseModelDraft(
        {
          sentences: [
            {
              text: 'A claim.',
              type: 'evidence',
              section: 'Evidence',
              citations: [],
              quotes: ['Something nobody said.'],
            },
          ],
        },
        bundle(),
        { baseUrl: 'http://localhost:1', model: 'mock', mode: 'review' },
      ),
    ).toThrow('has no source');
  });
});
