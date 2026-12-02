import type { DatabaseSync } from 'node:sqlite';
import type { AcademicSource, Citability, IntegrityNotice, ScreeningStance } from '../types.js';
import type { Brief } from '../brief/brief.js';
import { loadExtractionState } from '../extraction/extraction.js';
import { loadStanceState } from '../stance/stance.js';
import { isCitable } from '../verification/citability.js';
import {
  formatBibliography,
  formatCitation,
} from '../citation/csl.js';
import { normaliseText } from '../text/normalise.js';
import { firstAuthorSurname, shortHash } from '../text/ids.js';

export type DraftSentenceType = 'evidence' | 'synthesis' | 'coverage' | 'framing';
export type DraftStatus = 'kept' | 'kept_marked' | 'held' | 'dropped';
export type SupportLabel =
  | 'supported'
  | 'partial'
  | 'unsupported'
  | 'contradicted';

export interface SupportResult {
  label: SupportLabel;
  confidence?: number;
  rationale?: string;
  model: string;
  method: 'model';
}

export interface SentenceOverride {
  action: 'restored' | 'dropped';
  reviewer: string;
  rationale?: string;
  at: string;
}

export interface DraftQuote {
  sourceId: string;
  quote: string;
  location?: string;
  start?: number;
  end?: number;
}

export interface DraftCoverage {
  included?: number;
  sourcesWithEvidence?: number;
  claims?: number;
  supports?: number;
  opposes?: number;
  mixed?: number;
  unclear?: number;
  unlabelled?: number;
}

export interface DraftCheckResult {
  check: string;
  ok: boolean;
  message?: string;
}

export interface DraftSentence {
  id: string;
  text: string;
  type: DraftSentenceType;
  section: string;
  citations: string[];
  quotes: DraftQuote[];
  coverage?: DraftCoverage;
  status: DraftStatus;
  checks: DraftCheckResult[];
  support?: SupportResult;
  override?: SentenceOverride;
}

export interface EvidenceClaim {
  id: string;
  sourceId: string;
  sourceTitle: string;
  authors: string[];
  year: number | null;
  doi?: string;
  citability: Citability;
  integrity: IntegrityNotice[];
  stance?: ScreeningStance;
  field: string;
  value: string;
  quote: string;
  location?: string;
  quoteStart?: number;
  quoteEnd?: number;
}

export interface EvidenceSource {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  doi?: string;
  venue?: string;
  type?: string;
  citability: Citability;
  integrity: IntegrityNotice[];
  stance?: ScreeningStance;
  stanceConfirmed?: boolean;
  relevance?: string;
  rank: number;
  fields: string[];
  abstract?: string;
}

export interface ArgumentNode {
  sourceId: string;
  title: string;
  authors: string[];
  year: number | null;
  stance: ScreeningStance | 'unlabelled';
  relevance?: string;
  claims: number;
  quote?: string;
}

export interface ArgumentMap {
  thesis: string;
  supports: ArgumentNode[];
  opposes: ArgumentNode[];
  mixed: ArgumentNode[];
  unclear: ArgumentNode[];
  unlabelled: ArgumentNode[];
  strongestSupport?: ArgumentNode;
  strongestOppose?: ArgumentNode;
}

export interface EvidenceBundle {
  runId: string;
  query: string;
  fields: string[];
  brief?: Brief;
  claims: EvidenceClaim[];
  sources: EvidenceSource[];
  counts: {
    included: number;
    withEvidence: number;
    claims: number;
  };
  unquoted: Array<{ sourceId: string; field: string; value: string }>;
}

export interface StructuredDraft {
  id: string;
  runId: string;
  mode: 'review' | 'argue';
  writer: 'template' | 'model';
  model?: string;
  fields: string[];
  citationStyle?: string;
  citationStyleXml?: string;
  title: string;
  sentences: DraftSentence[];
  argumentMap?: ArgumentMap;
  createdAt: string;
  basis: {
    included: number;
    withEvidence: number;
    claims: number;
  };
}

export class DraftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DraftError';
  }
}

export function buildEvidenceBundle(
  db: DatabaseSync,
  runId: string,
  fields: string[],
  brief?: Brief,
): EvidenceBundle {
  const state = loadExtractionState(db, runId, fields);
  const claims: EvidenceClaim[] = [];
  const sources: EvidenceSource[] = [];
  const unquoted: Array<{ sourceId: string; field: string; value: string }> = [];

  const stanceById = new Map<string, ScreeningStance>();
  if (brief?.thesis) {
    const stance = loadStanceState(db, runId, brief.thesis, { all: true });
    for (const item of stance.sources) {
      if (item.stance) stanceById.set(item.source.id, item.stance);
    }
  }

  for (const row of state.rows) {
    const sourceFields: string[] = [];
    const stance = stanceById.get(row.source.id);
    const normalisedSource = normaliseText(row.source.abstract ?? '');

    for (const field of fields) {
      const value = row.values[field];
      if (!value) continue;
      sourceFields.push(field);
      const quote =
        row.quotes[field] ??
        (field === 'quote' ? value : quoteFromAbstract(row.source, value));
      if (!quote) {
        unquoted.push({ sourceId: row.source.id, field, value });
        continue;
      }

      const normalisedQuote = normaliseText(quote);
      const quoteStart = normalisedQuote
        ? normalisedSource.indexOf(normalisedQuote)
        : -1;
      const quoteEnd =
        quoteStart >= 0 ? quoteStart + normalisedQuote.length : undefined;

      claims.push({
        id: `claim-${shortHash(`${row.source.id}|${field}|${value}|${quote}`)}`,
        sourceId: row.source.id,
        sourceTitle: row.source.title,
        authors: row.source.authors,
        year: row.source.year,
        ...(row.source.doi ? { doi: row.source.doi } : {}),
        citability: row.citability,
        integrity: row.verification.integrity,
        ...(stance ? { stance } : {}),
        field,
        value,
        quote,
        ...(row.locations[field] ? { location: row.locations[field] } : {}),
        ...(quoteStart >= 0 && quoteEnd != null ? { quoteStart, quoteEnd } : {}),
      });
    }

    sources.push({
      id: row.source.id,
      title: row.source.title,
      authors: row.source.authors,
      year: row.source.year,
      ...(row.source.doi ? { doi: row.source.doi } : {}),
      ...(row.source.venue ? { venue: row.source.venue } : {}),
      ...(row.source.type ? { type: row.source.type } : {}),
      citability: row.citability,
      integrity: row.verification.integrity,
      ...(stance ? { stance, stanceConfirmed: true } : {}),
      ...(row.relevance ? { relevance: row.relevance } : {}),
      rank: row.rank,
      fields: sourceFields,
      ...(row.source.abstract ? { abstract: row.source.abstract } : {}),
    });
  }

  const withEvidence = new Set(claims.map((claim) => claim.sourceId)).size;

  return {
    runId,
    query: state.query,
    fields,
    ...(brief ? { brief } : {}),
    claims,
    sources: sources.sort((a, b) => a.rank - b.rank),
    counts: {
      included: state.rows.length,
      withEvidence,
      claims: claims.length,
    },
    unquoted,
  };
}

export function generateTemplateDraft(
  bundle: EvidenceBundle,
  brief?: Brief,
): StructuredDraft {
  const sentences: DraftSentence[] = [];
  const title =
    brief?.question ??
    brief?.thesis ??
    `Literature review: ${bundle.query}`;

  sentences.push(
    sentence({
      text: 'This review reports only confirmed evidence. Each evidence sentence carries a citation and a quoted span.',
      type: 'framing',
      section: 'Overview',
    }),
  );

  const sourceWord = bundle.counts.included === 1 ? 'source' : 'sources';
  const haveWord = bundle.counts.withEvidence === 1 ? 'has' : 'have';
  const claimWord = bundle.counts.claims === 1 ? 'claim is' : 'claims are';

  sentences.push(
    sentence({
      text: `The review includes ${bundle.counts.included} ${sourceWord}; ${bundle.counts.withEvidence} ${haveWord} confirmed evidence and ${bundle.counts.claims} ${claimWord} available.`,
      type: 'coverage',
      section: 'Overview',
      coverage: {
        included: bundle.counts.included,
        sourcesWithEvidence: bundle.counts.withEvidence,
        claims: bundle.counts.claims,
      },
    }),
  );

  const fields = [...new Set(bundle.claims.map((claim) => claim.field))];
  for (const field of fields) {
    const section = titleCase(field);
    for (const claim of bundle.claims.filter((item) => item.field === field)) {
      const marker = citationMarker(claim);
      sentences.push(
        sentence({
          text: `{{cite:${claim.sourceId}}} ${asSentence(claim.value)}${marker}`,
          type: 'evidence',
          section,
          citations: [claim.sourceId],
          quotes: [quoteFor(claim)],
        }),
      );
    }
  }

  const distinctCitations = [...new Set(bundle.claims.map((claim) => claim.sourceId))];
  if (distinctCitations.length >= 2) {
    sentences.push(
      sentence({
        text: `The confirmed evidence covers multiple sources. {{cite:${distinctCitations[0]}}} {{cite:${distinctCitations[1]}}}`,
        type: 'synthesis',
        section: 'Synthesis',
        citations: distinctCitations.slice(0, 2),
        quotes: [],
      }),
    );
  }

  if (bundle.unquoted.length) {
    sentences.push(
      sentence({
        text: 'Values without a quote are listed in the appendix and are not used as evidence.',
        type: 'framing',
        section: 'Synthesis',
      }),
    );
  }

  return {
    id: `draft-${shortHash(`${bundle.runId}|${bundle.claims.map((claim) => claim.id).join('|')}`)}`,
    runId: bundle.runId,
    mode: 'review',
    writer: 'template',
    fields: bundle.fields,
    title,
    sentences,
    createdAt: new Date().toISOString(),
    basis: bundle.counts,
  };
}

export function buildArgumentBundle(
  db: DatabaseSync,
  runId: string,
  thesis: string,
  fields: string[],
  options: { allowSuggested?: boolean } = {},
): EvidenceBundle {
  const bundle = buildEvidenceBundle(db, runId, fields);
  const stance = loadStanceState(db, runId, thesis);
  const stanceById = new Map<
    string,
    { label: ScreeningStance; confirmed: boolean }
  >();

  for (const item of stance.sources) {
    if (item.stance) {
      stanceById.set(item.source.id, {
        label: item.stance,
        confirmed: true,
      });
    } else if (options.allowSuggested === true && item.suggestion) {
      stanceById.set(item.source.id, {
        label: item.suggestion.label,
        confirmed: false,
      });
    }
  }

  return {
    ...bundle,
    sources: bundle.sources.map((source) => {
      const value = stanceById.get(source.id);
      return value
        ? { ...source, stance: value.label, stanceConfirmed: value.confirmed }
        : source;
    }),
    claims: bundle.claims.map((claim) => {
      const value = stanceById.get(claim.sourceId);
      return value ? { ...claim, stance: value.label } : claim;
    }),
  };
}

export function buildArgumentMap(
  bundle: EvidenceBundle,
  thesis: string,
): ArgumentMap {
  const groups = {
    supports: [] as ArgumentNode[],
    opposes: [] as ArgumentNode[],
    mixed: [] as ArgumentNode[],
    unclear: [] as ArgumentNode[],
    unlabelled: [] as ArgumentNode[],
  };

  for (const source of bundle.sources) {
    const claims = bundle.claims.filter(
      (claim) => claim.sourceId === source.id,
    );
    const node: ArgumentNode = {
      sourceId: source.id,
      title: source.title,
      authors: source.authors,
      year: source.year,
      stance: source.stance ?? 'unlabelled',
      ...(source.relevance ? { relevance: source.relevance } : {}),
      claims: claims.length,
      ...(claims[0]?.quote ? { quote: claims[0].quote } : {}),
    };
    groups[node.stance].push(node);
  }

  for (const group of Object.values(groups)) {
    group.sort((a, b) => {
      const priority = relevancePriority(a.relevance) - relevancePriority(b.relevance);
      if (priority !== 0) return priority;
      if (b.claims !== a.claims) return b.claims - a.claims;
      return (b.year ?? 0) - (a.year ?? 0);
    });
  }

  return {
    thesis,
    ...groups,
    ...(groups.supports[0] ? { strongestSupport: groups.supports[0] } : {}),
    ...(groups.opposes[0] ? { strongestOppose: groups.opposes[0] } : {}),
  };
}

export function generateArgumentDraft(
  bundle: EvidenceBundle,
  thesis: string,
  map: ArgumentMap,
): StructuredDraft {
  const sentences: DraftSentence[] = [];
  const anySuggested = bundle.sources.some(
    (source) => source.stance && source.stanceConfirmed === false,
  );
  const supportCount = map.supports.length;
  const opposeCount = map.opposes.length;
  const mixedCount = map.mixed.length;
  const unclearCount = map.unclear.length;
  const unlabelledCount = map.unlabelled.length;

  sentences.push(
    sentence({
      text: `This argument map uses ${anySuggested ? 'confirmed and suggested' : 'confirmed'} evidence and stance labels.`,
      type: 'framing',
      section: 'Overview',
    }),
  );

  sentences.push(
    sentence({
      text: `The map has ${supportCount} supporting, ${opposeCount} opposing, ${mixedCount} mixed and ${unclearCount} unclear sources, with ${unlabelledCount} unlabelled.`,
      type: 'coverage',
      section: 'Overview',
      coverage: {
        supports: supportCount,
        opposes: opposeCount,
        mixed: mixedCount,
        unclear: unclearCount,
        unlabelled: unlabelledCount,
      },
    }),
  );

  const groups: Array<{
    stance: ScreeningStance;
    label: string;
  }> = [
    { stance: 'supports', label: 'Supporting evidence' },
    { stance: 'opposes', label: 'Counter-evidence' },
    { stance: 'mixed', label: 'Mixed evidence' },
  ];

  for (const group of groups) {
    for (const claim of bundle.claims.filter(
      (item) => item.stance === group.stance,
    )) {
      sentences.push(
        sentence({
          text: `{{cite:${claim.sourceId}}} ${asSentence(claim.value)}${citationMarker(claim)}`,
          type: 'evidence',
          section: group.label,
          citations: [claim.sourceId],
          quotes: [quoteFor(claim)],
        }),
      );
    }
  }

  if (map.strongestSupport && map.strongestOppose) {
    sentences.push(
      sentence({
        text: `The evidence is divided on this thesis. {{cite:${map.strongestSupport.sourceId}}} {{cite:${map.strongestOppose.sourceId}}}`,
        type: 'synthesis',
        section: 'Synthesis',
        citations: [map.strongestSupport.sourceId, map.strongestOppose.sourceId],
        quotes: [],
      }),
    );
  } else if (map.strongestSupport || map.strongestOppose) {
    sentences.push(
      sentence({
        text: 'The confirmed evidence falls on one side of this thesis.',
        type: 'framing',
        section: 'Synthesis',
      }),
    );
  }

  sentences.push(
    sentence({
      text: 'A confirmed source that contradicts the strongest opposing evidence would change the conclusion.',
      type: 'framing',
      section: 'What would change the conclusion',
    }),
  );

  return {
    id: `draft-${shortHash(`${bundle.runId}|${thesis}|${bundle.claims.map((claim) => claim.id).join('|')}`)}`,
    runId: bundle.runId,
    mode: 'argue',
    writer: 'template',
    fields: bundle.fields,
    title: `Argument: ${thesis}`,
    sentences,
    argumentMap: map,
    createdAt: new Date().toISOString(),
    basis: bundle.counts,
  };
}

export function checkDraft(
  bundle: EvidenceBundle,
  draft: StructuredDraft,
): StructuredDraft {
  const sources = new Map(bundle.sources.map((source) => [source.id, source]));
  const claimsByQuote = new Map<string, EvidenceClaim>();
  for (const claim of bundle.claims) {
    claimsByQuote.set(
      `${claim.sourceId}\u0000${normaliseText(claim.quote)}`,
      claim,
    );
  }

  const checked = draft.sentences.map((item) => {
    const checks: DraftCheckResult[] = [];
    const plain = stripCitationTokens(item.text);

    // 1. Schema
    const schemaOk =
      Boolean(item.id && item.text.trim()) &&
      ['evidence', 'synthesis', 'coverage', 'framing'].includes(item.type) &&
      Array.isArray(item.citations) &&
      Array.isArray(item.quotes) &&
      (item.type !== 'evidence' ||
        (item.citations.length >= 1 && item.quotes.length >= 1)) &&
      (item.type !== 'synthesis' || item.citations.length >= 2) &&
      (item.type !== 'coverage' ||
        (Boolean(item.coverage) && item.citations.length === 0)) &&
      (item.type !== 'framing' || item.citations.length === 0);
    checks.push(check('1. schema', schemaOk, schemaOk ? undefined : 'missing type, citations, quotes or coverage'));

    // 2. IDs
    const missing = item.citations.filter((id) => {
      const source = sources.get(id);
      return !source || !isCitable(source.citability);
    });
    let warnedOk = true;
    for (const id of item.citations) {
      const source = sources.get(id);
      if (!source) continue;
      const warning = warningNotice(source.integrity);
      if (
        source.citability === 'citable_warned' &&
        warning &&
        !plain.includes(warning)
      ) {
        warnedOk = false;
      }
    }
    checks.push(
      check(
        '2. IDs',
        missing.length === 0 && warnedOk,
        missing.length
          ? `missing or non-citable: ${missing.join(', ')}`
          : warnedOk
            ? undefined
            : 'a citable_warned source is missing its integrity notice',
      ),
    );

    // 3. Quotes
    const quoteFailures: string[] = [];
    for (const quote of item.quotes) {
      const source = sources.get(quote.sourceId);
      if (!source?.abstract) {
        quoteFailures.push(`${quote.sourceId}: no stored source text`);
        continue;
      }

      const normalisedQuote = normaliseText(quote.quote);
      const claim = claimsByQuote.get(
        `${quote.sourceId}\u0000${normalisedQuote}`,
      );

      const sourceText = normaliseText(source.abstract);
      let start = quote.start ?? claim?.quoteStart;
      let end = quote.end ?? claim?.quoteEnd;
      if (start == null || end == null) {
        const found = normalisedQuote ? sourceText.indexOf(normalisedQuote) : -1;
        if (found < 0) {
          quoteFailures.push(`${quote.sourceId}: quote not found`);
          continue;
        }
        start = found;
        end = found + normalisedQuote.length;
      }

      if (sourceText.slice(start, end) !== normalisedQuote) {
        quoteFailures.push(`${quote.sourceId}: quote span mismatch`);
      }
    }
    checks.push(
      check(
        '3. quotes',
        quoteFailures.length === 0,
        quoteFailures.length ? quoteFailures.join('; ') : undefined,
      ),
    );

    // 4. Numbers
    const numbers = plain.match(/\d+(?:[.,]\d+)?/g) ?? [];
    let numbersOk = true;
    let numbersMessage: string | undefined;
    if (item.type === 'evidence' || item.type === 'synthesis') {
      const text = item.quotes.map((quote) => normaliseText(quote.quote)).join(' ');
      const missingNumbers = numbers.filter((number) => !containsNumber(text, number));
      numbersOk = missingNumbers.length === 0;
      if (!numbersOk) numbersMessage = `numbers not in quotes: ${missingNumbers.join(', ')}`;
    } else if (item.type === 'coverage') {
      const values = Object.values(item.coverage ?? {}).filter(
        (value): value is number => typeof value === 'number',
      );
      const wrong = numbers.filter((number) => !values.includes(Number(number.replace(/,/g, ''))));
      numbersOk = wrong.length === 0;
      if (!numbersOk) numbersMessage = `coverage numbers do not match: ${wrong.join(', ')}`;
    } else if (item.type === 'framing') {
      const framingText = normaliseText(plain);
      const hasCitationToken = /\{\{cite:[^}]+\}\}/.test(item.text);
      const hasStudyTitle = [...sources.values()].some((source) => {
        const title = normaliseText(source.title);
        return title.length >= 10 && framingText.includes(title);
      });
      numbersOk = numbers.length === 0 && !hasCitationToken && !hasStudyTitle;
      if (!numbersOk) {
        numbersMessage =
          'framing sentences must not contain numbers, citations or study titles';
      }
    }
    checks.push(check('4. numbers', numbersOk, numbersMessage));

    // 5. Synthesis shape
    const uniqueCitations = new Set(item.citations);
    let synthesisOk = item.type !== 'synthesis' || uniqueCitations.size >= 2;
    let synthesisMessage =
      item.type === 'synthesis' && uniqueCitations.size < 2
        ? 'synthesis needs at least two distinct claims'
        : undefined;
    if (
      item.type === 'synthesis' &&
      /\b(disagree|disagreement|contrast|divided|mixed|however|oppos\w*)/i.test(plain)
    ) {
      const labels = [...uniqueCitations]
        .map((id) => sources.get(id)?.stance)
        .filter((label): label is ScreeningStance => Boolean(label));
      if (labels.length >= 2) {
        synthesisOk = new Set(labels).size >= 2;
        synthesisMessage = synthesisOk
          ? undefined
          : 'disagreement language needs two sources with differing stances';
      }
    }
    checks.push(check('5. synthesis shape', synthesisOk, synthesisMessage));

    // 6. Support is a separate model pass, applied later by applySupportCheck.
    const failed = checks.some((result) => !result.ok);

    return {
      ...item,
      status: failed ? 'dropped' : 'kept',
      checks,
    } satisfies DraftSentence;
  });

  const placed =
    draft.mode === 'argue'
      ? checked.map((item) => placeArgumentSentence(item, sources))
      : checked;

  // 8. Repeats. Small models sometimes write the same sentence twice; keep
  // the first.
  const seen = new Set<string>();
  const unique = placed.map((item) => {
    if (item.status === 'dropped') return item;
    const key = normaliseText(stripCitationTokens(item.text));
    if (!seen.has(key)) {
      seen.add(key);
      return item;
    }
    return {
      ...item,
      status: 'dropped' as const,
      checks: [...item.checks, check('8. repeat', false, 'repeats an earlier sentence')],
    };
  });

  return { ...draft, sentences: unique };
}

/** Section order for an argument draft. */
export const ARGUMENT_SECTIONS = [
  'Overview',
  'Supporting evidence',
  'Counter-evidence',
  'Mixed evidence',
  'Synthesis',
  'What would change the conclusion',
] as const;

const STANCE_SECTIONS: Partial<Record<ScreeningStance, string>> = {
  supports: 'Supporting evidence',
  opposes: 'Counter-evidence',
  mixed: 'Mixed evidence',
};

/**
 * 7. Placement. The writer chooses a section for each sentence, but in an
 * argument the stance labels decide it: evidence from an opposing source
 * belongs under Counter-evidence whatever the writer called it. Sentences are
 * moved, not dropped, because the move is deterministic; the check records
 * where each one came from.
 */
function placeArgumentSentence(
  item: DraftSentence,
  sources: Map<string, EvidenceSource>,
): DraftSentence {
  const current = canonicalArgumentSection(item.section);
  const named = current ?? item.section;
  // A framing sentence has no citation, so it does not belong in an evidence
  // section; small models label uncited claims as framing to place them there.
  if (item.type === 'framing' && Object.values(STANCE_SECTIONS).includes(named)) {
    return {
      ...item,
      section: named,
      status: 'dropped',
      checks: [
        ...item.checks,
        check(
          '7. placement',
          false,
          `framing sentence under ${named}; a claim there needs a citation and a quote`,
        ),
      ],
    };
  }
  const target = argumentSectionFor(item, named, sources);
  if (target === item.section) return item;
  if (target === named) return { ...item, section: target };

  return {
    ...item,
    section: target,
    checks: [
      ...item.checks,
      check('7. placement', true, `moved from ${item.section || 'no section'} to ${target}`),
    ],
  };
}

function argumentSectionFor(
  item: DraftSentence,
  section: string,
  sources: Map<string, EvidenceSource>,
): string {
  const cited = [...new Set(item.citations)];
  if (!cited.length || item.type === 'framing' || item.type === 'coverage') {
    return section;
  }

  const targets = cited.map((id) => {
    const stance = sources.get(id)?.stance;
    return stance ? STANCE_SECTIONS[stance] : undefined;
  });
  // A source with no usable stance (unclear or unlabelled) gives no basis
  // for moving the sentence.
  if (targets.some((target) => !target)) return section;
  const distinct = new Set(targets);
  const inStanceSection = Object.values(STANCE_SECTIONS).includes(section);

  if (distinct.size > 1) {
    // Sources on different sides are compared under Synthesis.
    return inStanceSection ? 'Synthesis' : section;
  }

  const [only] = distinct;
  if (inStanceSection) return only!;
  // A single source is not a synthesis; put it with its side.
  if (section === 'Synthesis' && cited.length < 2) return only!;
  return section;
}

function canonicalArgumentSection(section: string): string | undefined {
  const key = section.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  if (!key) return undefined;
  if (/\bcounter|\boppos|\bagainst\b/.test(key)) return 'Counter-evidence';
  if (/\bmixed\b/.test(key)) return 'Mixed evidence';
  if (/\bsupport/.test(key)) return 'Supporting evidence';
  if (/\bsynthes/.test(key)) return 'Synthesis';
  if (/\boverview\b|\bintroduction\b/.test(key)) return 'Overview';
  if (/\bchange\b/.test(key)) return 'What would change the conclusion';
  return undefined;
}

export function renderDraftMarkdown(
  bundle: EvidenceBundle,
  draft: StructuredDraft,
  style: string = 'apa',
): string {
  const kept = draft.sentences.filter(
    (item) => item.status === 'kept' || item.status === 'kept_marked',
  );
  const held = draft.sentences.filter((item) => item.status === 'held');
  const dropped = draft.sentences.filter((item) => item.status === 'dropped');
  const sourcesById = new Map(bundle.sources.map((source) => [source.id, source]));
  const cited = new Set<string>();
  let citationFallback = false;
  const noteCitationFallback = () => {
    citationFallback = true;
  };

  const moved = draft.sentences.filter(
    (item) =>
      item.status !== 'dropped' &&
      item.checks.some((result) => result.check === '7. placement'),
  ).length;
  const lines: string[] = [`# ${draft.title}`, ''];

  const writer =
    draft.writer === 'model'
      ? `Model writer (${draft.model ?? 'unknown'})`
      : 'Template writer';

  lines.push(
    `*${writer}. ${kept.length} kept, ${held.length} held, ${dropped.length} dropped. ` +
      `${bundle.counts.included} included sources, ${bundle.counts.withEvidence} with confirmed evidence, ` +
      `${bundle.counts.claims} claims. Support check ${draft.sentences.some((item) => item.support) ? 'run' : 'not run'}.` +
      `${moved ? ` ${moved} moved to the section that matches ${moved === 1 ? 'its' : 'their'} stance labels.` : ''}*`,
    '',
  );

  if (draft.argumentMap) {
    const map = draft.argumentMap;
    lines.push('## Argument map', '');
    lines.push(`- Supports: ${map.supports.length}`);
    lines.push(`- Opposes: ${map.opposes.length}`);
    lines.push(`- Mixed: ${map.mixed.length}`);
    lines.push(`- Unclear: ${map.unclear.length}`);
    lines.push(`- Unlabelled: ${map.unlabelled.length}`);
    if (map.strongestSupport) {
      lines.push(`- Strongest supporting: ${nodeLabel(map.strongestSupport)}`);
    }
    if (map.strongestOppose) {
      lines.push(`- Strongest opposing: ${nodeLabel(map.strongestOppose)}`);
    }
    lines.push('');
  }

  // Group by section in first-appearance order; models sometimes return to a
  // section after leaving it, which would otherwise repeat the heading.
  // An argument always uses the canonical order, so a moved sentence does not
  // pull its section ahead of the others.
  const sectionOrder = [...new Set(kept.map((item) => item.section))];
  if (draft.mode === 'argue') {
    const rank = (name: string) => {
      const index = (ARGUMENT_SECTIONS as readonly string[]).indexOf(name);
      return index < 0 ? ARGUMENT_SECTIONS.length - 1.5 : index;
    };
    sectionOrder.sort((a, b) => rank(a) - rank(b));
  }
  const grouped = sectionOrder.flatMap((name) =>
    kept.filter((item) => item.section === name),
  );

  let section = '';
  for (const item of grouped) {
    if (item.section && item.section !== section) {
      section = item.section;
      lines.push(`## ${section}`, '');
    }
    for (const citation of item.citations) cited.add(citation);
    const rendered = renderSentence(
      item,
      sourcesById,
      style,
      noteCitationFallback,
    );
    const marker =
      item.override?.action === 'restored'
        ? ` [restored by ${item.override.reviewer}]`
        : item.status === 'kept_marked'
          ? ' [partial support]'
          : '';
    lines.push(`${rendered}${marker}`, '');
  }

  if (bundle.unquoted.length) {
    lines.push('## Appendix: unquoted values', '');
    for (const item of bundle.unquoted) {
      lines.push(`- ${item.sourceId} · ${item.field}: ${item.value}`);
    }
    lines.push('');
  }

  if (held.length) {
    lines.push('## Appendix: held for review', '');
    for (const item of held) {
      const label =
        item.override?.action === 'dropped'
          ? 'dropped by reviewer'
          : item.support?.label ?? 'held';
      const rationale =
        item.override?.rationale ?? item.support?.rationale;
      lines.push(
        `- ${item.text} — ${label}${rationale ? ` — ${rationale}` : ''}`,
      );
    }
    lines.push('');
  }

  if (dropped.length) {
    lines.push('## Appendix: dropped sentences', '');
    for (const item of dropped) {
      const reasons = item.checks
        .filter((result) => !result.ok)
        .map((result) => result.message ?? result.check)
        .join('; ');
      lines.push(`- ${item.text} — ${reasons}`);
    }
    lines.push('');
  }

  const citedSources = [...cited]
    .map((id) => sourcesById.get(id))
    .filter((source): source is EvidenceSource => Boolean(source));
  const bibliography = formatBibliography(
    citedSources,
    style,
    noteCitationFallback,
  );

  if (citationFallback) {
    lines.push('*Citation rendering fell back to source IDs.*', '');
  }
  lines.push('## References', '');
  for (const entry of bibliography) {
    lines.push(`- ${entry}`);
  }
  lines.push('');

  return lines.join('\n');
}

export function formatDraftJson(draft: StructuredDraft): string {
  return `${JSON.stringify(draft, null, 2)}\n`;
}

function sentence(input: {
  text: string;
  type: DraftSentenceType;
  section: string;
  citations?: string[];
  quotes?: DraftQuote[];
  coverage?: DraftCoverage;
}): DraftSentence {
  return {
    id: `sentence-${shortHash(input.text)}`,
    text: input.text,
    type: input.type,
    section: input.section,
    citations: input.citations ?? [],
    quotes: input.quotes ?? [],
    ...(input.coverage ? { coverage: input.coverage } : {}),
    status: 'kept',
    checks: [],
  };
}

function check(name: string, ok: boolean, message?: string): DraftCheckResult {
  return { check: name, ok, ...(message ? { message } : {}) };
}

function quoteFromAbstract(
  source: AcademicSource,
  value: string,
): string | undefined {
  const abstract = source.abstract;
  if (!abstract) return undefined;
  const sentences = abstract
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  return sentences.find((sentence) =>
    sentence.toLowerCase().includes(value.toLowerCase()),
  );
}

function citationMarker(claim: EvidenceClaim): string {
  if (claim.citability === 'citable_warned') {
    const notice = warningNotice(claim.integrity);
    return notice ? ` [${notice}]` : ' [integrity notice]';
  }
  if (claim.citability === 'citable_marked') return ' [likely valid]';
  if (claim.citability === 'citable_attested') return ' [attested]';
  return '';
}

function quoteFor(claim: EvidenceClaim): DraftQuote {
  return {
    sourceId: claim.sourceId,
    quote: claim.quote,
    ...(claim.location ? { location: claim.location } : {}),
    ...(claim.quoteStart != null && claim.quoteEnd != null
      ? { start: claim.quoteStart, end: claim.quoteEnd }
      : {}),
  };
}

function warningNotice(notices: IntegrityNotice[]): string | undefined {
  if (notices.includes('retracted')) return 'retracted';
  if (notices.includes('withdrawn')) return 'withdrawn';
  if (notices.includes('expression_of_concern')) return 'expression of concern';
  return undefined;
}

function renderSentence(
  item: DraftSentence,
  sources: Map<string, EvidenceSource>,
  style: string,
  onCitationFallback?: () => void,
): string {
  const cited = item.citations
    .map((id) => sources.get(id))
    .filter((source): source is EvidenceSource => Boolean(source));
  const citation = formatCitation(cited, style, onCitationFallback);
  let first = true;

  return item.text
    .replace(/\{\{cite:[^}]+\}\}/g, () => {
      if (first && citation) {
        first = false;
        return citation;
      }
      return '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function stripCitationTokens(text: string): string {
  return text.replace(/\{\{cite:[^}]+\}\}/g, ' ').replace(/\s+/g, ' ').trim();
}

function containsNumber(text: string, number: string): boolean {
  const escaped = number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\d])${escaped}([^\\d]|$)`).test(text);
}

function asSentence(value: string): string {
  const clean = value.trim();
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function relevancePriority(value: string | undefined): number {
  switch (value) {
    case 'core':
      return 0;
    case 'supporting':
      return 1;
    case 'peripheral':
      return 2;
    default:
      return 3;
  }
}

function nodeLabel(node: ArgumentNode): string {
  const surname = firstAuthorSurname(node.authors[0]) || 'Anon';
  return `${surname} (${node.year ?? 'n.d.'}) — ${node.title}`;
}
