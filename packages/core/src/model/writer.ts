import type {
  EvidenceBundle,
  DraftCoverage,
  DraftQuote,
  DraftSentence,
  DraftSentenceType,
  StructuredDraft,
} from '../drafting/drafting.js';
import { shortHash } from '../text/ids.js';
import {
  chatJson,
  ModelError,
  type ChatMessage,
  type ModelClientOptions,
} from './client.js';

export interface ModelWriterOptions extends ModelClientOptions {
  mode: 'review' | 'argue';
  thesis?: string;
}

const SENTENCE_TYPES = new Set<DraftSentenceType>([
  'evidence',
  'synthesis',
  'coverage',
  'framing',
]);

/** JSON schema for the draft, used to constrain output where supported. */
export const MODEL_DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    sentences: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          type: {
            type: 'string',
            enum: ['evidence', 'synthesis', 'coverage', 'framing'],
          },
          section: { type: 'string' },
          citations: { type: 'array', items: { type: 'string' } },
          quotes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sourceId: { type: 'string' },
                quote: { type: 'string' },
              },
              required: ['sourceId', 'quote'],
            },
          },
          coverage: {
            type: 'object',
            additionalProperties: { type: 'number' },
          },
        },
        required: ['text', 'type', 'section', 'citations', 'quotes'],
      },
    },
  },
  required: ['title', 'sentences'],
} as const;

export function buildModelMessages(
  bundle: EvidenceBundle,
  options: ModelWriterOptions,
): ChatMessage[] {
  const stanceCounts = {
    supports: bundle.sources.filter((source) => source.stance === 'supports')
      .length,
    opposes: bundle.sources.filter((source) => source.stance === 'opposes')
      .length,
    mixed: bundle.sources.filter((source) => source.stance === 'mixed').length,
    unclear: bundle.sources.filter((source) => source.stance === 'unclear')
      .length,
    unlabelled: bundle.sources.filter((source) => !source.stance).length,
  };

  const sections =
    options.mode === 'argue'
      ? 'Overview, Supporting evidence, Counter-evidence, Mixed evidence, Synthesis, What would change the conclusion'
      : 'Overview, Evidence, Synthesis, Gaps, Conclusion';

  const rules = [
    'Use only the sources and claims in the evidence. Do not add sources, studies, quotes, statistics or facts.',
    'Every evidence sentence needs at least one citation and at least one quote copied verbatim from a claim\'s "quote".',
    'Put {{cite:SOURCE_ID}} in the text where a citation belongs, and list the same source IDs in "citations".',
    'SOURCE_ID is a source "id" such as "doi:10.1000/xyz". Never cite a claimId.',
    'Synthesis sentences need at least two distinct citations. Only claim disagreement when the cited sources have different stance labels.',
    'Coverage sentences may use only the supplied counts and must add a "coverage" object, e.g. {"included": 7}, whose values match the numbers in the sentence. Other sentence types have no "coverage".',
    'Framing sentences contain no facts, numbers, study names or citations.',
    `Use these sections, in order: ${sections}.`,
    ...(options.mode === 'argue'
      ? [
          'Put each source\'s evidence under the section given for that source: a source that opposes the thesis goes under Counter-evidence, never Supporting evidence. Sentences that compare sources go under Synthesis and cite at least two.',
        ]
      : []),
    'Cover every source. Write in your own words; the quotes carry the evidence.',
  ];

  const outputShape = {
    title: 'string',
    sentences: [
      {
        text: 'sentence with {{cite:SOURCE_ID}}',
        type: 'evidence | synthesis | coverage | framing',
        section: 'section name',
        citations: ['SOURCE_ID'],
        quotes: [{ sourceId: 'SOURCE_ID', quote: 'exact quote from a claim' }],
      },
    ],
  };

  const system = [
    'You are a careful literature review writer. You write only from the evidence the user supplies, and you never introduce a source, quote, statistic, study or fact that is not in it.',
    '',
    'Rules:',
    ...rules.map((rule, index) => `${index + 1}. ${rule}`),
    '',
    `Respond with one JSON object and nothing else, shaped like this:`,
    JSON.stringify(outputShape),
    'Do not repeat the evidence back.',
  ].join('\n');

  // Compact, one record per line: small models copy large pretty-printed JSON
  // back instead of answering it.
  const sourceLines = bundle.sources.map((source) =>
    JSON.stringify({
      id: source.id,
      label: citationLabel(source.authors, source.year),
      title: source.title,
      stance: source.stance ?? null,
      ...(options.mode === 'argue' && source.stance && STANCE_SECTION[source.stance]
        ? { section: STANCE_SECTION[source.stance] }
        : {}),
    }),
  );
  const claimLines = bundle.claims.map((claim) =>
    JSON.stringify({
      claimId: claim.id,
      sourceId: claim.sourceId,
      field: claim.field,
      value: claim.value,
      quote: claim.quote,
    }),
  );
  const counts = { ...bundle.counts, ...stanceCounts };

  const user = [
    `Task: ${options.mode === 'argue' ? 'write an argument for and against the thesis' : 'write a literature review'}.`,
    options.thesis ? `Thesis: ${options.thesis}` : null,
    bundle.brief?.question ? `Question: ${bundle.brief.question}` : null,
    `Counts: ${JSON.stringify(counts)}`,
    '',
    'Sources:',
    ...sourceLines,
    '',
    'Claims:',
    ...claimLines,
    '',
    `Now write the ${options.mode === 'argue' ? 'argument' : 'review'} as one JSON object with "title" and "sentences".`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

const STANCE_SECTION: Partial<Record<string, string>> = {
  supports: 'Supporting evidence',
  opposes: 'Counter-evidence',
  mixed: 'Mixed evidence',
};

function citationLabel(authors: string[], year?: number | null): string {
  const surname = (name: string | undefined) => {
    if (!name) return 'Unknown';
    if (name.includes(',')) return name.split(',')[0]!.trim();
    const parts = name.trim().split(/\s+/);
    return parts[parts.length - 1] ?? name;
  };
  const first = surname(authors[0]);
  const lead =
    authors.length > 2
      ? `${first} et al.`
      : authors.length === 2
        ? `${first} and ${surname(authors[1])}`
        : first;
  return `${lead}, ${year ?? 'n.d.'}`;
}

export async function generateModelDraft(
  bundle: EvidenceBundle,
  options: ModelWriterOptions,
): Promise<StructuredDraft> {
  const raw = await chatJson(
    {
      ...options,
      schema: options.schema ?? (MODEL_DRAFT_SCHEMA as unknown as Record<string, unknown>),
    },
    buildModelMessages(bundle, options),
  );
  return parseModelDraft(raw, bundle, options);
}

export function parseModelDraft(
  raw: unknown,
  bundle: EvidenceBundle,
  options: ModelWriterOptions,
): StructuredDraft {
  const data = asRecord(raw, 'output');
  const title =
    typeof data.title === 'string' && data.title.trim()
      ? data.title.trim()
      : defaultTitle(bundle, options);
  const rows = data.sentences;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new ModelError('Model output has no sentences');
  }

  const sourceOfClaim = new Map(
    bundle.claims.map((claim) => [claim.id, claim.sourceId]),
  );
  const sentences = rows.map((row, index) =>
    normaliseClaimCitations(
      parseSentence(row, index, (quote) =>
        bundle.claims.find((claim) => claim.quote.trim() === quote)?.sourceId,
      ),
      sourceOfClaim,
    ),
  );

  return {
    id: `draft-${shortHash(
      `${bundle.runId}|${options.mode}|${sentences.map((item) => item.text).join('|')}`,
    )}`,
    runId: bundle.runId,
    mode: options.mode,
    writer: 'model',
    model: options.model,
    fields: bundle.fields,
    title,
    sentences,
    createdAt: new Date().toISOString(),
    basis: bundle.counts,
  };
}

type QuoteSourceLookup = (quote: string) => string | undefined;

function parseSentence(
  raw: unknown,
  index: number,
  sourceOfQuote: QuoteSourceLookup = () => undefined,
): DraftSentence {
  const data = asRecord(raw, `sentence ${index + 1}`);
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  if (!text) {
    throw new ModelError(`Model sentence ${index + 1} has no text`);
  }

  // An unknown type (models invent ones like "counter-evidence") is checked
  // as evidence, the strictest type: it is kept only if it has a citation and
  // a verbatim quote. One bad label should not discard the whole draft.
  const citations = parseStringArray(data.citations, `sentence ${index + 1} citations`);
  // A "coverage" or "framing" sentence that cites sources is making a claim
  // about them; small models use these labels to slip claims past the evidence
  // checks. Check it as evidence instead.
  const declared =
    typeof data.type === 'string' &&
    SENTENCE_TYPES.has(data.type as DraftSentenceType)
      ? (data.type as DraftSentenceType)
      : 'evidence';
  const type: DraftSentenceType =
    citations.length && (declared === 'coverage' || declared === 'framing')
      ? 'evidence'
      : declared;

  const quotes = parseQuotes(data.quotes, index, (quote) =>
    sourceOfQuote(quote) ?? (citations.length === 1 ? citations[0] : undefined),
  );
  const coverage = parseCoverage(data.coverage);
  const section =
    typeof data.section === 'string' && data.section.trim()
      ? data.section.trim()
      : 'Draft';

  return {
    id: `sentence-${shortHash(text)}`,
    text,
    type,
    section,
    citations,
    quotes,
    ...(coverage ? { coverage } : {}),
    status: 'kept',
    checks: [],
  };
}

/**
 * Small models sometimes cite a claim id where a source id belongs. Each claim
 * belongs to exactly one source, so the mapping is unambiguous and the
 * provenance checks still run on the result. They also often list citations
 * without placing a {{cite:...}} token in the text.
 */
function normaliseClaimCitations(
  sentence: DraftSentence,
  sourceOfClaim: Map<string, string>,
): DraftSentence {
  const toSource = (id: string) => sourceOfClaim.get(id) ?? id;
  let text = sentence.text.replace(
    /\{\{cite:([^}]+)\}\}/g,
    (_match, id: string) => `{{cite:${toSource(id.trim())}}}`,
  );
  const citations = [...new Set(sentence.citations.map(toSource))];
  // A cited sentence with no token would render without its citation. Put
  // the token before the closing punctuation; rendering fills in every listed
  // source at the first token.
  if (
    citations.length &&
    (sentence.type === 'evidence' || sentence.type === 'synthesis') &&
    !/\{\{cite:[^}]+\}\}/.test(text)
  ) {
    text = text.replace(/\s*([.!?])?\s*$/, ` {{cite:${citations[0]}}}$1`);
  }
  return {
    ...sentence,
    text,
    citations,
    quotes: sentence.quotes.map((quote) => ({
      ...quote,
      sourceId: toSource(quote.sourceId),
    })),
  };
}

function parseStringArray(value: unknown, field: string): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    throw new ModelError(`${field} must be an array`);
  }
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseQuotes(
  value: unknown,
  index: number,
  sourceOfQuote: QuoteSourceLookup,
): DraftQuote[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    throw new ModelError(`Model sentence ${index + 1} quotes must be an array`);
  }

  return value.map((quote, quoteIndex) => {
    // Without enforced structured output some models give the quote text
    // alone. Attribute it from the claim it copies, or the sentence's only
    // citation; check 3 still requires it to be verbatim from that source.
    if (typeof quote === 'string') {
      const text = quote.trim();
      const sourceId = text ? sourceOfQuote(text) : undefined;
      if (!sourceId) {
        throw new ModelError(
          `Model sentence ${index + 1} quote ${quoteIndex + 1} has no source`,
        );
      }
      return { sourceId, quote: text };
    }
    const data = asRecord(quote, `sentence ${index + 1} quote ${quoteIndex + 1}`);
    if (typeof data.sourceId !== 'string' || !data.sourceId.trim()) {
      throw new ModelError(
        `Model sentence ${index + 1} quote ${quoteIndex + 1} needs sourceId`,
      );
    }
    if (typeof data.quote !== 'string' || !data.quote.trim()) {
      throw new ModelError(
        `Model sentence ${index + 1} quote ${quoteIndex + 1} needs quote`,
      );
    }
    return {
      sourceId: data.sourceId.trim(),
      quote: data.quote.trim(),
      ...(typeof data.location === 'string' && data.location.trim()
        ? { location: data.location.trim() }
        : {}),
    };
  });
}

function parseCoverage(value: unknown): DraftCoverage | undefined {
  if (value == null) return undefined;
  const data = asRecord(value, 'coverage');
  const coverage: DraftCoverage = {};
  for (const [key, raw] of Object.entries(data)) {
    const number =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim()
          ? Number(raw)
          : Number.NaN;
    if (Number.isFinite(number)) {
      (coverage as Record<string, number>)[key] = number;
    }
  }
  return Object.keys(coverage).length ? coverage : undefined;
}

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ModelError(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function defaultTitle(
  bundle: EvidenceBundle,
  options: ModelWriterOptions,
): string {
  if (options.mode === 'argue') {
    return `Argument: ${options.thesis ?? bundle.query}`;
  }
  return (
    bundle.brief?.question ??
    bundle.brief?.thesis ??
    `Literature review: ${bundle.query}`
  );
}
