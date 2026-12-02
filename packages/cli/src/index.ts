#!/usr/bin/env node
import { Command } from 'commander';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline/promises';
import path from 'node:path';
import { create as createTar } from 'tar';
import {
  applySupportCheck,
  BriefError,
  buildArgumentBundle,
  buildArgumentMap,
  buildEvidenceBundle,
  checkDraft,
  citability,
  counterQuery,
  createRun,
  CRITICAL_TERMS,
  DEFAULT_FIELDS,
  detectExtractionFormat,
  detectScreeningFormat,
  detectStanceFormat,
  findProject,
  finishRun,
  dropHeldSentence,
  formatBibtex,
  formatBriefJson,
  formatBriefSummary,
  formatCsl,
  formatCsv,
  formatDoctorReport,
  formatDraftJson,
  formatEvidenceCsv,
  formatEvidenceJson,
  formatEvidenceTable,
  formatQueueJson,
  formatQueueTable,
  formatRerunReport,
  formatScreeningCsv,
  formatScreeningJson,
  formatScreeningTable,
  formatSearchJson,
  formatSourcesExport,
  formatStanceCsv,
  formatStanceJson,
  formatStanceTable,
  formatTable,
  generateArgumentDraft,
  generateModelDraft,
  generateTemplateDraft,
  getDraft,
  getLatestDraft,
  getLatestRun,
  getRun,
  hashSnapshot,
  heldSentences,
  importExtractionValues,
  importScreeningDecisions,
  importStances,
  initProject,
  isCitable,
  loadDraftSnapshot,
  loadExtractionState,
  loadRunSources,
  loadScreeningState,
  loadStanceState,
  markdownToDocx,
  normaliseStyle,
  openProject,
  parseExtractionValues,
  parseScreeningDecisions,
  parseStances,
  readBrief,
  recordAuditEvent,
  recordExtraction,
  recordExtractionSuggestion,
  recordModelArtifact,
  recordScreeningDecision,
  recordScreeningSuggestion,
  recordStanceDecision,
  recordStanceSuggestionFor,
  registerCslStyle,
  renderDraftMarkdown,
  replayRun,
  rerunRun,
  runDoctor,
  RerunError,
  restoreHeldSentence,
  runCitationChase,
  runChase,
  describeChaseLinks,
  includedSources,
  saveChaseRun,
  attestSource,
  withdrawAttestation,
  AttestationError,
  getAttestation,
  getStoredVerification,
  attestable,
  type ChaseDirection,
  runSourceCounts,
  saveBrief,
  saveDraft,
  savePayload,
  saveRunSources,
  searchLiterature,
  setRunModel,
  shortHash,
  snapshotForRankedSources,
  suggestExtraction,
  suggestScreening,
  suggestStance,
  verifyDoi,
  verifyModelArtifact,
  CitationError,
  DraftError,
  ExtractionError,
  ModelError,
  QueueError,
  ScreeningError,
  StanceError,
  type ExtractionSummary,
  type ModelProgress,
  type ParsedBrief,
  type RankedSource,
  type RetrievalPayload,
  type RunRow,
  type SearchResult,
  type ScreeningDecision,
  type ScreeningReasonCode,
  type ScreeningRelevance,
  type ScreeningState,
  type ScreeningSummary,
  type StanceState,
  type StanceSummary,
  type StructuredDraft,
  type VerificationRecord,
  type VerifiedDoi,
} from '@michaelborck/winnow-core';

const VERSION = '1.4.0';

class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

interface SearchCliOptions {
  project?: string;
  brief?: string;
  limit: string;
  since?: string;
  until?: string;
  type?: string;
  openAccess?: boolean;
  counter?: boolean;
  provider: string;
  format: string;
  out?: string;
  save: boolean;
  abstracts: boolean;
  checkLinks?: boolean;
  mailto?: string;
  openAlexKey?: string;
  web?: boolean;
  braveKey?: string;
  serperKey?: string;
  searxngUrl?: string;
  fallbackOrder?: string;
}

interface VerifyCliOptions {
  format: string;
  out?: string;
  links: boolean;
  mailto?: string;
}

interface ScreenCliOptions {
  run?: string;
  brief?: string;
  all?: boolean;
  interactive?: boolean;
  decisions?: string;
  suggest?: boolean;
  dropExcluded?: boolean;
  reviewer?: string;
  format: string;
  out?: string;
}

interface ExtractCliOptions {
  run?: string;
  fields?: string;
  suggest?: boolean;
  interactive?: boolean;
  decisions?: string;
  reviewer?: string;
  format: string;
  out?: string;
}

interface ReviewCliOptions {
  run?: string;
  brief?: string;
  fields?: string;
  writer?: string;
  model?: string;
  baseUrl?: string;
  support?: boolean;
  supportModel?: string;
  style?: string;
  csl?: string;
  format: string;
  out?: string;
  save: boolean;
  allowRemoteModel?: boolean;
  modelTimeout?: string;
  think?: boolean;
}

interface StanceCliOptions {
  run?: string;
  thesis?: string;
  brief?: string;
  all?: boolean;
  suggest?: boolean;
  interactive?: boolean;
  decisions?: string;
  reviewer?: string;
  format: string;
  out?: string;
}

interface ArgueCliOptions {
  run?: string;
  thesis?: string;
  brief?: string;
  fields?: string;
  writer?: string;
  model?: string;
  baseUrl?: string;
  support?: boolean;
  supportModel?: string;
  style?: string;
  csl?: string;
  format: string;
  out?: string;
  save: boolean;
  allowSuggested?: boolean;
  allowRemoteModel?: boolean;
  modelTimeout?: string;
  think?: boolean;
}

interface CounterCliOptions {
  topic?: string;
  of?: string;
  thesis?: string;
  limit: string;
  provider: string;
  format: string;
  out?: string;
  mailto?: string;
  openAlexKey?: string;
  s2Key?: string;
  web?: boolean;
  braveKey?: string;
  serperKey?: string;
  searxngUrl?: string;
  fallbackOrder?: string;
}

interface AttestCliOptions {
  source?: string;
  note?: string;
  textFile?: string;
  withdraw?: boolean;
  list?: boolean;
  run?: string;
  reviewer?: string;
}

interface ChaseCliOptions {
  of?: string[];
  fromIncluded?: boolean;
  backward?: boolean;
  forward?: boolean;
  run?: string;
  carry: boolean;
  limit: string;
  perSeed: string;
  format: string;
  out?: string;
  mailto?: string;
  openAlexKey?: string;
  s2Key?: string;
}

interface QueueCliOptions {
  draft?: string;
  run?: string;
  restore?: string;
  drop?: string;
  reviewer?: string;
  rationale?: string;
  format: string;
  out?: string;
}

interface ExportCliOptions {
  run?: string;
  draft?: string;
  kind: string;
  fields?: string;
  all?: boolean;
  format?: string;
  out?: string;
}

interface RerunCliOptions {
  project?: string;
  live?: boolean;
  diff?: boolean;
  format: string;
}

interface DoctorCliOptions {
  project?: string;
  baseUrl?: string;
  model?: string;
  mailto?: string;
  offline?: boolean;
  format: string;
  out?: string;
}

interface ProjectExportCliOptions {
  out?: string;
}

interface ProjectDeleteCliOptions {
  purge?: boolean;
  yes?: boolean;
}

interface CachePurgeCliOptions {
  project?: string;
}

const program = new Command();

program
  .name('winnow')
  .description('Find, verify, and weigh the literature. Locally.')
  .version(VERSION);

program
  .command('init <name>')
  .description('Create a project folder and database')
  .option('--path <dir>', 'parent directory (default: current directory)')
  .action(async (name: string, options: { path?: string }) => {
    try {
      const project = await initProject(name, options.path);
      project.db.close();
      process.stdout.write(`Created ${project.root}\n`);
      process.stdout.write(
        `Project database: ${path.join(project.root, '.winnow', 'project.sqlite')}\n`,
      );
      process.exitCode = 0;
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
  });

program
  .command('brief <file>')
  .description('Validate a brief file and print its parsed fields')
  .option('--format <format>', 'text or json', 'text')
  .action(async (file: string, options: { format: string }) => {
    const format = parseFormat(options.format, ['text', 'json']);
    try {
      const parsed = await readBrief(file);
      if (format === 'json' && parsed.warnings.length) {
        for (const warning of parsed.warnings) {
          process.stderr.write(`winnow: ${warning.field}: ${warning.message}\n`);
        }
      }
      const output =
        format === 'json'
          ? formatBriefJson(parsed.brief)
          : formatBriefSummary(parsed);
      await emit(output);
      process.exitCode = 0;
    } catch (error) {
      if (error instanceof BriefError) throw new UsageError(error.message);
      throw error;
    }
  });

program
  .command('search [topic]')
  .description('Explore: retrieve, deduplicate, verify, rank and select sources')
  .option('--project <path>', 'project directory or name (default: nearest project)')
  .option('--brief <file>', 'brief file with question, thesis and filters')
  .option('--limit <n>', 'maximum selected sources', '40')
  .option('--since <year>', 'earliest publication year')
  .option('--until <year>', 'latest publication year')
  .option('--type <type>', 'source type filter, e.g. article or preprint')
  .option('--open-access', 'only sources with an open-access link')
  .option('--counter', 'also run a separate counter-evidence search')
  .option('--provider <list>', 'comma-separated providers', 'openalex,crossref')
  .option('--format <format>', 'table, json, csv, bibtex or csl', 'table')
  .option('--out <file>', 'write output to a file')
  .option('--no-save', 'do not write the run to a project database')
  .option('--no-abstracts', 'omit abstracts from table output')
  .option('--check-links', 'probe landing pages (slow; informational only)')
  .option('--mailto <email>', 'polite-pool email for scholarly APIs')
  .option('--openalex-key <key>', 'OpenAlex API key (or set OPENALEX_API_KEY)')
  .option(
    '--web',
    'include grey-literature web results (Brave, Serper or SearXNG)',
  )
  .option('--brave-key <key>', 'Brave API key (or set BRAVE_API_KEY)')
  .option('--serper-key <key>', 'Serper API key (or set SERPER_API_KEY)')
  .option('--searxng-url <url>', 'SearXNG URL (or set SEARXNG_URL)')
  .option(
    '--fallback-order <list>',
    'web provider order (or set SEARCH_FALLBACK_ORDER)',
  )
  .action(async (topicArg: string | undefined, options: SearchCliOptions) => {
    let parsedBrief: ParsedBrief | undefined;
    if (options.brief) {
      try {
        parsedBrief = await readBrief(options.brief);
      } catch (error) {
        if (error instanceof BriefError) throw new UsageError(error.message);
        throw error;
      }
      for (const warning of parsedBrief.warnings) {
        process.stderr.write(`winnow: ${warning.field}: ${warning.message}\n`);
      }
    }

    const topic =
      topicArg?.trim() ||
      parsedBrief?.brief.question ||
      parsedBrief?.brief.thesis;
    if (!topic) {
      throw new UsageError('Provide a topic, or a brief with a question or thesis');
    }

    const limit = parseLimit(options.limit);
    const since =
      parseYear(options.since, 'since') ?? parsedBrief?.brief.filters.since;
    const until =
      parseYear(options.until, 'until') ?? parsedBrief?.brief.filters.until;
    if (since && until && since > until) {
      throw new UsageError('--since must not be later than --until');
    }

    const types = options.type
      ? options.type
          .split(',')
          .map((type) => type.trim())
          .filter(Boolean)
      : parsedBrief?.brief.filters.types;

    const openAccessOnly =
      options.openAccess === true ||
      parsedBrief?.brief.filters.openAccess === true;

    const mailto = options.mailto?.trim() || process.env.WINNOW_MAILTO;
    const openAlexKey =
      options.openAlexKey?.trim() || process.env.OPENALEX_API_KEY;

    if (parsedBrief?.brief.counter && !options.counter) {
      process.stderr.write(
        'winnow: brief asks for counter-evidence; add --counter, or run ' +
          '`winnow counter` after screening. It is saved as a separate run.\n',
      );
    }
    if (parsedBrief?.brief.filters.languages.length) {
      process.stderr.write(
        'winnow: language filtering is not available yet; filters.languages ignored\n',
      );
    }

    const format = parseFormat(options.format, ['table', 'json', 'csv', 'bibtex', 'csl']);
    const projectRoot = options.save
      ? await resolveProjectRoot(options.project)
      : null;

    const providers = options.provider
      .split(',')
      .map((provider) => provider.trim())
      .filter(Boolean);
    if (options.web && !providers.includes('web')) providers.push('web');

    const braveApiKey =
      options.braveKey?.trim() || process.env.BRAVE_API_KEY;
    const serperApiKey =
      options.serperKey?.trim() || process.env.SERPER_API_KEY;
    const searxngUrl =
      options.searxngUrl?.trim() || process.env.SEARXNG_URL;
    const searchFallbackEnabled = process.env.SEARCH_FALLBACK_ENABLED !== '0';
    const searchFallbackOrder =
      options.fallbackOrder?.trim() || process.env.SEARCH_FALLBACK_ORDER;

    if (
      providers.includes('web') &&
      !braveApiKey &&
      !serperApiKey &&
      !searxngUrl
    ) {
      process.stderr.write(
        'winnow: web search needs BRAVE_API_KEY, SERPER_API_KEY or SEARXNG_URL; web results will be unavailable\n',
      );
    }

    const result = await searchLiterature(topic, {
      limit,
      since,
      until,
      type: options.type,
      types,
      openAccessOnly,
      providers,
      mailto,
      openAlexApiKey: openAlexKey,
      checkLinks: options.checkLinks === true,
      braveApiKey,
      serperApiKey,
      searxngUrl,
      searchFallbackEnabled,
      searchFallbackOrder,
    });

    const snapshot = snapshotForRankedSources(result.runId, result.query, result.sources);
    const selected = result.sources.filter((source) => source.selected);

    let savedPath: string | null = null;
    let briefId: string | null = null;
    let payloadFailures: Array<{
      provider: string;
      reason: string;
      message: string;
    }> = [];
    if (projectRoot) {
      const project = await openProject(projectRoot);
      try {
        if (parsedBrief) {
          briefId = saveBrief(project.db, parsedBrief.brief);
        }
        createRun(project.db, {
          id: result.runId,
          query: result.query,
          config: {
            limit,
            since,
            until,
            type: options.type,
            types,
            openAccessOnly,
            providers: providers.join(','),
            webConfigured: Boolean(braveApiKey || serperApiKey || searxngUrl),
            searchFallbackEnabled,
            searchFallbackOrder: searchFallbackOrder ?? null,
            checkLinks: options.checkLinks === true,
            mailto: mailto ?? null,
            openAlexKeyConfigured: Boolean(openAlexKey),
            briefId,
            briefPath: parsedBrief?.brief.path ?? null,
          },
        });
        payloadFailures = await savePayloads(
          project.db,
          project.root,
          result.runId,
          result.payloads,
        );
        saveRunSources(project.db, result.runId, result.query, result.sources);
        finishRun(project.db, result.runId, {
          outputSha256: hashSnapshot(snapshot),
          stages: {
            retrieve:
              result.failures.length || payloadFailures.length ? 'partial' : 'ok',
            verify: 'ok',
            rank: 'ok',
          },
          componentHealth: {
            failed: result.failures.length > 0 || payloadFailures.length > 0,
            failures: [...result.failures, ...payloadFailures],
          },
        });
        recordAuditEvent(project.db, {
          runId: result.runId,
          actor: 'system',
          action: 'search',
          payload: {
            selected: result.selectedCount,
            citable: result.citableCount,
            failures: result.failures,
            payloadFailures: payloadFailures.length,
          },
        });
        savedPath = project.root;
      } finally {
        project.db.close();
      }
    }

    const output = renderSearchOutput(format, result, selected, options.abstracts);
    await emit(output, options.out);
    emitSearchSummary(result, savedPath, options.out);
    for (const failure of payloadFailures) {
      process.stderr.write(
        `winnow: payload ${failure.provider} not stored: ${failure.message}\n`,
      );
    }

    let counterFailed = false;
    if (options.counter) {
      const counter = await runCounterPass({
        projectRoot,
        topic,
        limit,
        providers,
        mailto: options.mailto,
        counterOf: result.runId,
        braveApiKey,
        serperApiKey,
        searxngUrl,
        searchFallbackEnabled,
        searchFallbackOrder,
      });
      process.stderr.write(
        `counter run ${counter.runId} ${counter.saved ? 'saved' : 'not saved'} ` +
          `with ${counter.selectedCount} selected\n`,
      );
      for (const failure of [
        ...counter.failures,
        ...counter.payloadFailures,
      ]) {
        process.stderr.write(
          `winnow: counter payload ${failure.provider} not stored: ${failure.message}\n`,
        );
      }
      counterFailed =
        counter.failures.length > 0 || counter.payloadFailures.length > 0;
    }

    if (
      counterFailed ||
      result.failures.length > 0 ||
      payloadFailures.length > 0
    ) {
      process.exitCode = 1;
    } else if (result.citableCount === 0) process.exitCode = 3;
    else process.exitCode = 0;
  });

program
  .command('screen [project]')
  .description('Record human screening decisions for a run')
  .option('--run <run-id>', 'run to screen (default: latest completed)')
  .option('--brief <file>', 'brief with exclusion filters and criteria')
  .option('--all', 'include unselected sources')
  .option('--interactive', 'review sources one at a time')
  .option('--decisions <file>', 'import decisions from CSV or JSON')
  .option('--suggest', 'store heuristic tool suggestions')
  .option('--drop-excluded', 'hide sources matched by brief exclusion filters')
  .option('--reviewer <name>', 'reviewer for new decisions')
  .option('--format <format>', 'table, json or csv', 'table')
  .option('--out <file>', 'write output to a file')
  .action(async (projectArg: string | undefined, options: ScreenCliOptions) => {
    const format = parseFormat(options.format, ['table', 'json', 'csv']);
    if (options.decisions && (options.interactive || options.suggest)) {
      throw new UsageError(
        '--decisions cannot be combined with --interactive or --suggest',
      );
    }
    if (options.interactive && !process.stdin.isTTY) {
      throw new UsageError(
        '--interactive needs a terminal; use --decisions or --format csv',
      );
    }

    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      let brief;
      if (options.brief) {
        try {
          const parsed = await readBrief(options.brief);
          brief = parsed.brief;
          for (const warning of parsed.warnings) {
            process.stderr.write(
              `winnow: ${warning.field}: ${warning.message}\n`,
            );
          }
          saveBrief(project.db, brief);
        } catch (error) {
          if (error instanceof BriefError) throw new UsageError(error.message);
          throw error;
        }
      }

      let runId = options.run;
      if (!runId) {
        const latest = getLatestRun(project.db);
        if (!latest) {
          throw new UsageError(
            'No completed run found. Run `winnow search` first.',
          );
        }
        runId = latest.id;
      }

      const stateOptions = {
        all: options.all === true,
        brief,
        dropExcluded: options.dropExcluded === true,
      };
      const reviewer = options.reviewer?.trim() || userInfo().username;

      if (options.decisions) {
        let text: string;
        try {
          text = await readFile(options.decisions, 'utf8');
        } catch (error) {
          throw new UsageError(
            `Cannot read decisions file: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const decisionFormat = detectScreeningFormat(options.decisions, text);
        const decisions = parseScreeningDecisions(text, decisionFormat);
        if (!decisions.length) {
          throw new UsageError('No decisions found in the file');
        }
        const imported = importScreeningDecisions(
          project.db,
          runId,
          decisions,
          reviewer,
        );
        process.stderr.write(`imported ${imported.imported} decision(s)\n`);
        for (const skipped of imported.skipped) {
          process.stderr.write(`skipped ${skipped.key}: ${skipped.reason}\n`);
        }
      }

      if (options.suggest) {
        const state = loadScreeningState(project.db, runId, stateOptions);
        for (const source of state.sources) {
          const draft = suggestScreening(source);
          recordScreeningSuggestion(project.db, {
            runId,
            sourceId: source.source.id,
            ...draft,
          });
        }
        process.stderr.write(
          `stored ${state.sources.length} suggestion(s)\n`,
        );
      }

      if (options.interactive) {
        const state = loadScreeningState(project.db, runId, stateOptions);
        await runInteractiveScreening(project.db, state, runId, reviewer);
      }

      const summary = loadScreeningState(project.db, runId, stateOptions);
      const output = renderScreeningOutput(format, summary);
      await emit(output, options.out);

      if (format === 'csv' || options.out) {
        process.stderr.write(screeningCountsLine(summary));
      }
      process.exitCode = 0;
    } catch (error) {
      if (error instanceof ScreeningError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('stance [project]')
  .description('Label source stance relative to a thesis')
  .option('--run <run-id>', 'run to label (default: latest completed)')
  .option('--thesis <text>', 'thesis the stance is relative to')
  .option('--brief <file>', 'brief with a thesis')
  .option('--all', 'include unselected sources')
  .option('--suggest', 'store heuristic stance suggestions')
  .option('--interactive', 'label sources one at a time')
  .option('--decisions <file>', 'import stance labels from CSV or JSON')
  .option('--reviewer <name>', 'reviewer for new labels')
  .option('--format <format>', 'table, json or csv', 'table')
  .option('--out <file>', 'write output to a file')
  .action(async (projectArg: string | undefined, options: StanceCliOptions) => {
    const format = parseFormat(options.format, ['table', 'json', 'csv']);
    if (options.decisions && (options.interactive || options.suggest)) {
      throw new UsageError(
        '--decisions cannot be combined with --interactive or --suggest',
      );
    }
    if (options.interactive && !process.stdin.isTTY) {
      throw new UsageError(
        '--interactive needs a terminal; use --decisions or --format csv',
      );
    }

    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      let brief;
      if (options.brief) {
        try {
          const parsed = await readBrief(options.brief);
          brief = parsed.brief;
          for (const warning of parsed.warnings) {
            process.stderr.write(
              `winnow: ${warning.field}: ${warning.message}\n`,
            );
          }
          saveBrief(project.db, brief);
        } catch (error) {
          if (error instanceof BriefError) throw new UsageError(error.message);
          throw error;
        }
      }

      const thesis = (options.thesis ?? brief?.thesis ?? '').trim();
      if (!thesis) {
        throw new UsageError(
          'Stance needs a thesis. Pass --thesis or use a brief with a thesis.',
        );
      }

      let runId = options.run;
      if (!runId) {
        const latest = getLatestRun(project.db);
        if (!latest) {
          throw new UsageError(
            'No completed run found. Run `winnow search` first.',
          );
        }
        runId = latest.id;
      }

      const reviewer = options.reviewer?.trim() || userInfo().username;
      const stateOptions = { all: options.all === true };

      if (options.decisions) {
        let text: string;
        try {
          text = await readFile(options.decisions, 'utf8');
        } catch (error) {
          throw new UsageError(
            `Cannot read stance file: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const stanceFormat = detectStanceFormat(options.decisions, text);
        const inputs = parseStances(text, stanceFormat);
        if (!inputs.length) {
          throw new UsageError('No stance labels found in the file');
        }
        const imported = importStances(
          project.db,
          runId,
          thesis,
          inputs,
          reviewer,
        );
        process.stderr.write(`imported ${imported.imported} label(s)\n`);
        for (const skipped of imported.skipped) {
          process.stderr.write(`skipped ${skipped.key}: ${skipped.reason}\n`);
        }
      }

      if (options.suggest) {
        const state = loadStanceState(project.db, runId, thesis, stateOptions);
        for (const source of state.sources) {
          recordStanceSuggestionFor(project.db, {
            runId,
            sourceId: source.source.id,
            thesis,
            draft: suggestStance(source.source, thesis),
          });
        }
        process.stderr.write(
          `stored ${state.sources.length} stance suggestion(s)\n`,
        );
      }

      if (options.interactive) {
        const state = loadStanceState(project.db, runId, thesis, stateOptions);
        await runInteractiveStance(
          project.db,
          state,
          runId,
          thesis,
          reviewer,
        );
      }

      const summary = loadStanceState(project.db, runId, thesis, stateOptions);
      const output =
        format === 'json'
          ? formatStanceJson(summary)
          : format === 'csv'
            ? formatStanceCsv(summary)
            : formatStanceTable(summary);
      await emit(output, options.out);
      if (format === 'csv' || options.out) {
        process.stderr.write(stanceCountsLine(summary));
      }
      process.exitCode = 0;
    } catch (error) {
      if (error instanceof StanceError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('extract [project]')
  .description('Build a human-confirmed evidence table from included sources')
  .option('--run <run-id>', 'run to extract (default: latest completed)')
  .option('--fields <list>', 'comma-separated fields', DEFAULT_FIELDS.join(','))
  .option('--suggest', 'store heuristic extraction suggestions')
  .option('--interactive', 'review and confirm fields one at a time')
  .option('--decisions <file>', 'import confirmed values from CSV or JSON')
  .option('--reviewer <name>', 'reviewer for confirmed values')
  .option('--format <format>', 'table, json or csv', 'table')
  .option('--out <file>', 'write output to a file')
  .action(async (projectArg: string | undefined, options: ExtractCliOptions) => {
    const format = parseFormat(options.format, ['table', 'json', 'csv']);
    if (options.decisions && (options.interactive || options.suggest)) {
      throw new UsageError(
        '--decisions cannot be combined with --interactive or --suggest',
      );
    }
    if (options.interactive && !process.stdin.isTTY) {
      throw new UsageError(
        '--interactive needs a terminal; use --decisions or --format csv',
      );
    }

    const fields = parseFields(options.fields);
    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      let runId = options.run;
      if (!runId) {
        const latest = getLatestRun(project.db);
        if (!latest) {
          throw new UsageError(
            'No completed run found. Run `winnow search` first.',
          );
        }
        runId = latest.id;
      }

      const reviewer = options.reviewer?.trim() || userInfo().username;

      if (options.decisions) {
        let text: string;
        try {
          text = await readFile(options.decisions, 'utf8');
        } catch (error) {
          throw new UsageError(
            `Cannot read extraction file: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const valueFormat = detectExtractionFormat(options.decisions, text);
        const values = parseExtractionValues(text, valueFormat);
        if (!values.length) {
          throw new UsageError('No extraction values found in the file');
        }
        const imported = importExtractionValues(
          project.db,
          runId,
          values,
          reviewer,
        );
        process.stderr.write(`imported ${imported.imported} value(s)\n`);
        for (const skipped of imported.skipped) {
          process.stderr.write(`skipped ${skipped.key}: ${skipped.reason}\n`);
        }
      }

      if (options.suggest) {
        const state = loadExtractionState(project.db, runId, fields);
        let stored = 0;
        for (const row of state.rows) {
          for (const draft of suggestExtraction(row.source, fields)) {
            recordExtractionSuggestion(project.db, {
              runId,
              sourceId: row.source.id,
              ...draft,
            });
            stored += 1;
          }
        }
        process.stderr.write(
          `stored ${stored} suggestion(s) for ${state.rows.length} included source(s)\n`,
        );
      }

      if (options.interactive) {
        const state = loadExtractionState(project.db, runId, fields);
        await runInteractiveExtraction(project.db, state, runId, reviewer);
      }

      const summary = loadExtractionState(project.db, runId, fields);
      const output = renderExtractionOutput(format, summary);
      await emit(output, options.out);

      if (format === 'csv' || options.out) {
        process.stderr.write(extractionCountsLine(summary));
      }
      process.exitCode = summary.counts.included === 0 ? 3 : 0;
    } catch (error) {
      if (error instanceof ExtractionError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('review [project]')
  .description('Generate a grounded review draft from confirmed evidence')
  .option('--run <run-id>', 'run to review (default: latest completed)')
  .option('--brief <file>', 'brief with question, thesis and scope')
  .option('--fields <list>', 'comma-separated evidence fields', DEFAULT_FIELDS.join(','))
  .option('--writer <writer>', 'template or model', 'template')
  .option('--model <name>', 'model name for --writer model')
  .option('--base-url <url>', 'OpenAI-compatible base URL', 'http://localhost:11434/v1')
  .option('--allow-remote-model', 'consent to sending model data to a non-local endpoint')
  .option(
    '--model-timeout <seconds>',
    'give up after this many seconds without model output (default 90, or WINNOW_MODEL_TIMEOUT)',
  )
  .option('--think', 'let reasoning models think before writing (slower; off by default)')
  .option('--support', 'run a separate support entailment pass')
  .option('--support-model <name>', 'model for the support pass (default: --model)')
  .option('--style <style>', 'apa, vancouver or harvard', 'apa')
  .option('--csl <file>', 'custom CSL style file (overrides --style)')
  .option('--format <format>', 'markdown or json', 'markdown')
  .option('--out <file>', 'write output to a file')
  .option('--no-save', 'do not store the draft in the project database')
  .action(async (projectArg: string | undefined, options: ReviewCliOptions) => {
    if (options.brief && (await briefMode(options.brief)) === 'argue') {
      process.stderr.write('winnow: brief mode is argue; writing an argument\n');
      await runArgue(projectArg, options);
      return;
    }
    const format = parseFormat(options.format, ['markdown', 'json']);
    const writer = parseFormat(options.writer ?? 'template', [
      'template',
      'model',
    ]);
    const modelOptions =
      writer === 'model' ? modelEndpointOptions(options) : undefined;
    const supportModelOptions = options.support
      ? modelEndpointOptions({
          model: options.supportModel ?? options.model,
          baseUrl: options.baseUrl,
          allowRemoteModel: options.allowRemoteModel,
          modelTimeout: options.modelTimeout,
          think: options.think,
        })
      : undefined;
    const { style, xml: styleXml } = await resolveCitationStyle(options);
    const fields = parseFields(options.fields);
    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      let brief;
      if (options.brief) {
        try {
          const parsed = await readBrief(options.brief);
          brief = parsed.brief;
          for (const warning of parsed.warnings) {
            process.stderr.write(
              `winnow: ${warning.field}: ${warning.message}\n`,
            );
          }
          saveBrief(project.db, brief);
        } catch (error) {
          if (error instanceof BriefError) throw new UsageError(error.message);
          throw error;
        }
      }

      let runId = options.run;
      if (!runId) {
        const latest = getLatestRun(project.db);
        if (!latest) {
          throw new UsageError(
            'No completed run found. Run `winnow search` first.',
          );
        }
        runId = latest.id;
      }

      const bundle = buildEvidenceBundle(project.db, runId, fields, brief);
      if (bundle.claims.length === 0) {
        process.stderr.write(
          'winnow: no confirmed evidence with quotes. Run `winnow extract` first.\n',
        );
        process.exitCode = 3;
        return;
      }

      const remoteModel =
        modelOptions && !isLocalBaseUrl(modelOptions.baseUrl)
          ? modelOptions
          : supportModelOptions &&
              !isLocalBaseUrl(supportModelOptions.baseUrl)
            ? supportModelOptions
            : null;
      if (remoteModel) {
        process.stderr.write(
          `winnow: sending ${bundle.claims.length} claims from ` +
            `${bundle.sources.length} sources to ${hostOf(remoteModel.baseUrl)}\n`,
        );
      }

      if (modelOptions) {
        await recordModelArtifactFor(project.db, runId, modelOptions);
      }
      if (
        supportModelOptions &&
        supportModelOptions.model !== modelOptions?.model
      ) {
        await recordModelArtifactFor(project.db, runId, supportModelOptions);
      }

      const raw = modelOptions
        ? await generateModelDraft(bundle, {
            ...modelOptions,
            mode: 'review',
          })
        : generateTemplateDraft(bundle, brief);
      clearModelProgress();
      let checked = checkDraft(bundle, raw);
      if (supportModelOptions) {
        const outcome = await applySupportCheck(
          checked,
          bundle,
          supportModelOptions,
        );
        clearModelProgress();
        checked = outcome.draft;
        if (outcome.failed) {
          process.stderr.write(
            `winnow: support check failed for ${outcome.failed} sentence(s)\n`,
          );
        }
      }
      checked.fields = fields;
      checked.citationStyle = style;
      checked.citationStyleXml = styleXml;
      const markdown = renderDraftMarkdown(bundle, checked, style);

      let draftId: string | null = null;
      if (options.save) {
        const row = saveDraft(project.db, {
          runId,
          mode: checked.mode,
          writer: checked.writer,
          model: modelOptions?.model,
          markdown,
          structured: checked,
          bundle,
          basis: checked.basis,
        });
        draftId = row.id;
      }

      if (remoteModel) {
        recordAuditEvent(project.db, {
          runId,
          actor: 'user',
          action: 'remote_model_consent',
          payload: {
            draftId,
            host: hostOf(remoteModel.baseUrl),
            claims: bundle.claims.length,
            sources: bundle.sources.length,
            writer,
            support: Boolean(options.support),
          },
        });
      }

      const output = format === 'json' ? formatDraftJson(checked) : markdown;
      await emit(output, options.out);
      process.stderr.write(reviewSummary(checked, draftId));
      process.exitCode = 0;
    } catch (error) {
      if (error instanceof DraftError) throw new UsageError(error.message);
      if (error instanceof ExtractionError) throw new UsageError(error.message);
      if (error instanceof ModelError) throw new UsageError(error.message);
      if (error instanceof CitationError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('argue [project]')
  .description('Build an argument map and draft from stance labels and evidence')
  .option('--run <run-id>', 'run to argue from (default: latest completed)')
  .option('--thesis <text>', 'thesis to argue')
  .option('--brief <file>', 'brief with a thesis')
  .option('--fields <list>', 'comma-separated evidence fields', DEFAULT_FIELDS.join(','))
  .option('--writer <writer>', 'template or model', 'template')
  .option('--model <name>', 'model name for --writer model')
  .option('--base-url <url>', 'OpenAI-compatible base URL', 'http://localhost:11434/v1')
  .option('--allow-remote-model', 'consent to sending model data to a non-local endpoint')
  .option(
    '--model-timeout <seconds>',
    'give up after this many seconds without model output (default 90, or WINNOW_MODEL_TIMEOUT)',
  )
  .option('--think', 'let reasoning models think before writing (slower; off by default)')
  .option('--support', 'run a separate support entailment pass')
  .option('--support-model <name>', 'model for the support pass (default: --model)')
  .option('--style <style>', 'apa, vancouver or harvard', 'apa')
  .option('--csl <file>', 'custom CSL style file (overrides --style)')
  .option('--format <format>', 'markdown or json', 'markdown')
  .option('--out <file>', 'write output to a file')
  .option('--no-save', 'do not store the draft in the project database')
  .option('--allow-suggested', 'use suggested stances where unconfirmed')
  .action(runArgue);

program
  .command('counter [project]')
  .description('Run a counter-evidence search with critical terms')
  .option('--topic <text>', 'topic (default: latest run query)')
  .option('--of <doi>', 'citation chasing: citing papers of a DOI')
  .option('--thesis <text>', 'also store stance suggestions for the new run')
  .option('--limit <n>', 'maximum selected sources', '20')
  .option('--provider <list>', 'comma-separated providers', 'openalex,crossref')
  .option('--format <format>', 'table, json or csv', 'table')
  .option('--out <file>', 'write output to a file')
  .option('--mailto <email>', 'polite-pool email for scholarly APIs')
  .option('--openalex-key <key>', 'OpenAlex API key (or set OPENALEX_API_KEY)')
  .option('--s2-key <key>', 'Semantic Scholar API key (or set SEMANTIC_SCHOLAR_API_KEY)')
  .option('--web', 'include grey-literature web results')
  .option('--brave-key <key>', 'Brave API key (or set BRAVE_API_KEY)')
  .option('--serper-key <key>', 'Serper API key (or set SERPER_API_KEY)')
  .option('--searxng-url <url>', 'SearXNG URL (or set SEARXNG_URL)')
  .option(
    '--fallback-order <list>',
    'web provider order (or set SEARCH_FALLBACK_ORDER)',
  )
  .action(async (projectArg: string | undefined, options: CounterCliOptions) => {
    const format = parseFormat(options.format, ['table', 'json', 'csv']);
    const limit = parseLimit(options.limit);
    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      if (options.of && options.topic) {
        throw new UsageError('Use --of or --topic, not both');
      }
      const latest = getLatestRun(project.db);
      const topic =
        options.topic?.trim() ||
        latest?.query ||
        (options.of ? `citations of ${options.of}` : undefined);
      if (!topic) {
        throw new UsageError(
          'Counter needs --of, --topic, or a completed run to take the topic from.',
        );
      }

      const mailto = options.mailto?.trim() || process.env.WINNOW_MAILTO;
      const openAlexKey =
        options.openAlexKey?.trim() || process.env.OPENALEX_API_KEY;
      const s2Key =
        options.s2Key?.trim() || process.env.SEMANTIC_SCHOLAR_API_KEY;
      const providers = options.provider
        .split(',')
        .map((provider) => provider.trim())
        .filter(Boolean);
      if (options.web && !providers.includes('web')) providers.push('web');
      const braveApiKey =
        options.braveKey?.trim() || process.env.BRAVE_API_KEY;
      const serperApiKey =
        options.serperKey?.trim() || process.env.SERPER_API_KEY;
      const searxngUrl =
        options.searxngUrl?.trim() || process.env.SEARXNG_URL;
      const searchFallbackEnabled =
        process.env.SEARCH_FALLBACK_ENABLED !== '0';
      const searchFallbackOrder =
        options.fallbackOrder?.trim() || process.env.SEARCH_FALLBACK_ORDER;

      const result = options.of
        ? await runCitationChase(options.of, {
            limit,
            mailto,
            apiKey: s2Key,
          }).catch((error: unknown) => {
            throw new UsageError(
              error instanceof Error ? error.message : String(error),
            );
          })
        : await searchLiterature(counterQuery(topic), {
            limit,
            providers,
            mailto,
            openAlexApiKey: openAlexKey,
            checkLinks: false,
            braveApiKey,
            serperApiKey,
            searxngUrl,
            searchFallbackEnabled,
            searchFallbackOrder,
          });

      const snapshot = snapshotForRankedSources(
        result.runId,
        result.query,
        result.sources,
      );
      createRun(project.db, {
        id: result.runId,
        query: result.query,
        config: {
          polarity: 'counter',
          counterOf: latest?.id ?? null,
          chaseOf: options.of ?? null,
          topic,
          criticalTerms: options.of ? [] : CRITICAL_TERMS,
          limit,
          providers: options.of ? null : providers.join(','),
          webConfigured: Boolean(braveApiKey || serperApiKey || searxngUrl),
          searchFallbackEnabled,
          searchFallbackOrder: searchFallbackOrder ?? null,
          mailto: mailto ?? null,
          openAlexKeyConfigured: Boolean(openAlexKey),
          s2KeyConfigured: Boolean(s2Key),
        },
      });
      const payloadFailures = await savePayloads(
        project.db,
        project.root,
        result.runId,
        result.payloads,
      );
      saveRunSources(
        project.db,
        result.runId,
        result.query,
        result.sources,
      );
      finishRun(project.db, result.runId, {
        outputSha256: hashSnapshot(snapshot),
        stages: {
          retrieve:
            result.failures.length || payloadFailures.length ? 'partial' : 'ok',
          verify: 'ok',
          rank: 'ok',
        },
        componentHealth: {
          failed: result.failures.length > 0 || payloadFailures.length > 0,
          failures: [...result.failures, ...payloadFailures],
        },
      });
      recordAuditEvent(project.db, {
        runId: result.runId,
        actor: 'system',
        action: 'counter_search',
        payload: {
          selected: result.selectedCount,
          citable: result.citableCount,
          failures: result.failures,
          payloadFailures: payloadFailures.length,
          chaseOf: options.of ?? null,
        },
      });

      let suggested = 0;
      if (options.thesis) {
        const state = loadStanceState(
          project.db,
          result.runId,
          options.thesis,
          { all: true },
        );
        for (const source of state.sources) {
          recordStanceSuggestionFor(project.db, {
            runId: result.runId,
            sourceId: source.source.id,
            thesis: options.thesis,
            draft: suggestStance(source.source, options.thesis),
          });
          suggested += 1;
        }
      }

      const output =
        format === 'json'
          ? formatSearchJson(result)
          : format === 'csv'
            ? formatCsv(result.sources)
            : `${formatTable(result.sources, true)}\n`;
      await emit(output, options.out);

      process.stderr.write(
        `counter run ${result.runId} saved with ${result.selectedCount} selected` +
          `${options.thesis ? `; ${suggested} stance suggestion(s)` : ''}\n`,
      );
      for (const failure of payloadFailures) {
        process.stderr.write(
          `winnow: payload ${failure.provider} not stored: ${failure.message}\n`,
        );
      }
      if (result.failures.length || payloadFailures.length) process.exitCode = 1;
      else if (result.selectedCount === 0) process.exitCode = 3;
      else process.exitCode = 0;
    } catch (error) {
      if (error instanceof StanceError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('chase [project]')
  .description(
    'Backward and forward citation searching: the papers a seed cites and the papers that cite it',
  )
  .option('--of <doi>', 'seed DOI (repeat for several)', collectValues, [])
  .option('--from-included', 'use every included source in the run as a seed')
  .option('--backward', 'only the seeds\' reference lists')
  .option('--forward', 'only the papers that cite the seeds')
  .option('--run <run-id>', 'run whose included sources are seeds and carried over (default: latest)')
  .option('--no-carry', 'do not carry the run\'s included sources into the chase run')
  .option('--limit <n>', 'maximum new sources to keep', '50')
  .option('--per-seed <n>', 'citing papers to fetch per seed, most cited first', '50')
  .option('--format <format>', 'table, json or csv', 'table')
  .option('--out <file>', 'write output to a file')
  .option('--mailto <email>', 'polite-pool email for scholarly APIs')
  .option('--openalex-key <key>', 'OpenAlex API key (or set OPENALEX_API_KEY)')
  .option('--s2-key <key>', 'Semantic Scholar API key (or set SEMANTIC_SCHOLAR_API_KEY)')
  .action(async (projectArg: string | undefined, options: ChaseCliOptions) => {
    const format = parseFormat(options.format, ['table', 'json', 'csv']);
    const limit = parseLimit(options.limit);
    const perSeed = parseLimit(options.perSeed);
    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      const baseRun = options.run
        ? getRun(project.db, options.run)
        : getLatestRun(project.db);
      if (options.run && !baseRun) {
        throw new UsageError(`Run not found: ${options.run}`);
      }

      const included = baseRun
        ? includedSources(project.db, baseRun.id)
        : [];
      const seeds = [...(options.of ?? [])];
      if (options.fromIncluded) {
        if (!baseRun) {
          throw new UsageError('--from-included needs a run with screening decisions');
        }
        const withDoi = included.filter((item) => item.source.doi);
        if (!withDoi.length) {
          throw new UsageError(
            `Run ${baseRun.id} has no included sources with a DOI. Screen it first, or give seeds with --of.`,
          );
        }
        const skipped = included.length - withDoi.length;
        if (skipped) {
          process.stderr.write(
            `winnow: ${skipped} included source(s) have no DOI and are not used as seeds\n`,
          );
        }
        seeds.push(...withDoi.map((item) => item.source.doi!));
      }
      if (!seeds.length) {
        throw new UsageError('Chase needs seeds: give --of <doi> or --from-included');
      }

      const directions: ChaseDirection[] =
        options.backward && !options.forward
          ? ['backward']
          : options.forward && !options.backward
            ? ['forward']
            : ['backward', 'forward'];
      const carry = options.carry ? included : [];
      const mailto = options.mailto?.trim() || process.env.WINNOW_MAILTO;
      const openAlexKey =
        options.openAlexKey?.trim() || process.env.OPENALEX_API_KEY;
      const s2Key =
        options.s2Key?.trim() || process.env.SEMANTIC_SCHOLAR_API_KEY;

      process.stderr.write(
        `winnow: chasing ${directions.join(' and ')} from ${seeds.length} seed(s)…\n`,
      );
      const result = await runChase(seeds, {
        directions,
        limit,
        perSeed,
        mailto,
        openAlexApiKey: openAlexKey,
        s2ApiKey: s2Key,
        carry,
      });

      const { kept, payloadFailures } = await saveChaseRun(project, result, {
        directions,
        baseRunId: baseRun?.id ?? null,
        limit,
        perSeed,
        mailto,
        openAlexKeyConfigured: Boolean(openAlexKey),
        s2KeyConfigured: Boolean(s2Key),
      });

      const foundVia = (item: (typeof result.sources)[number]) =>
        describeChaseLinks(result.links[item.source.id], result.seeds);
      const output =
        format === 'json'
          ? `${JSON.stringify(
              {
                ...(JSON.parse(formatSearchJson(result)) as Record<string, unknown>),
                seeds: result.seeds,
                links: result.links,
                carried: result.carried,
                notKept: result.notKept,
              },
              null,
              2,
            )}\n`
          : format === 'csv'
            ? formatCsv(result.sources, [{ name: 'found_via', value: foundVia }])
            : `${formatTable(result.sources, true)}\n${chaseLinksTable(result, foundVia)}`;
      await emit(output, options.out);

      for (const seed of result.seeds) {
        const parts: string[] = [];
        if (seed.backward) {
          parts.push(
            seed.backward.provider
              ? `cites ${seed.backward.found}`
              : 'no reference list in OpenAlex or Semantic Scholar',
          );
        }
        if (seed.forward) {
          parts.push(
            `cited by ${seed.forward.found}${
              seed.forward.total != null && seed.forward.total > seed.forward.found
                ? ` of ${seed.forward.total}`
                : ''
            }`,
          );
        }
        const notes = seed.failures.length ? ` (${seed.failures.join('; ')})` : '';
        process.stderr.write(`  ${seed.label}: ${parts.join(', ')}${notes}\n`);
      }
      process.stderr.write(
        `chase run ${result.runId} saved: ${kept} new source(s)` +
          (result.carried
            ? `, plus ${result.carried} included source(s) carried from ${baseRun?.id}`
            : '') +
          (result.notKept
            ? `; ${result.notKept} more not kept (raise --limit to keep them)`
            : '') +
          '\n',
      );
      process.stderr.write(
        `Next: winnow screen --run ${result.runId}. It is now the latest run; ` +
          'earlier screening decisions, evidence and stance labels carry over.\n',
      );
      for (const failure of payloadFailures) {
        process.stderr.write(
          `winnow: payload ${failure.provider} not stored: ${failure.message}\n`,
        );
      }
      if (result.failures.length || payloadFailures.length) process.exitCode = 1;
      else if (kept === 0) process.exitCode = 3;
      else process.exitCode = 0;
    } finally {
      project.db.close();
    }
  });

program
  .command('attest [project]')
  .description(
    'Vouch for a source the indexes cannot check (a web page, report or record without a DOI) so it can be cited',
  )
  .option('--source <id>', 'source id to attest (see --list)')
  .option('--note <text>', 'what you checked, e.g. "Read the report on the agency site"')
  .option('--text-file <file>', 'text you read, so quotes from it can be checked')
  .option('--withdraw', 'withdraw the current attestation')
  .option('--list', 'list the run\'s sources that need attestation to be cited')
  .option('--run <run-id>', 'run to list (default: latest)')
  .option('--reviewer <name>', 'reviewer name (default: your user name)')
  .action(async (projectArg: string | undefined, options: AttestCliOptions) => {
    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);
    try {
      const reviewer = options.reviewer?.trim() || userInfo().username;
      if (options.list) {
        const run = options.run ? getRun(project.db, options.run) : getLatestRun(project.db);
        if (!run) throw new UsageError(options.run ? `Run not found: ${options.run}` : 'No runs yet');
        const rows = loadScreeningState(project.db, run.id, { all: true }).sources.filter(
          (item) => {
            const stored = getStoredVerification(project.db, item.source.id);
            return stored ? attestable(stored).ok : false;
          },
        );
        if (!rows.length) {
          process.stdout.write(`Run ${run.id} has no sources that need attestation.\n`);
          return;
        }
        for (const item of rows) {
          const attestation = getAttestation(project.db, item.source.id);
          const status = attestation
            ? `attested by ${attestation.reviewer}`
            : 'not attested';
          const where = item.source.url ? `\n    ${item.source.url}` : '';
          process.stdout.write(
            `${item.source.id}  [${status}${item.decision ? `; ${item.decision}` : ''}]\n    ${item.source.title}${where}\n`,
          );
        }
        return;
      }

      if (!options.source) {
        throw new UsageError('Give --source <id>, or --list to see which sources need attestation');
      }
      if (options.withdraw) {
        withdrawAttestation(project.db, {
          sourceId: options.source,
          reviewer,
          note: options.note,
        });
        process.stderr.write(`Attestation for ${options.source} withdrawn; it is not citable again.\n`);
        return;
      }
      if (!options.note?.trim()) {
        throw new UsageError('Attestation needs --note saying what you checked');
      }
      const text = options.textFile ? await readFile(options.textFile, 'utf8') : undefined;
      attestSource(project.db, {
        sourceId: options.source,
        reviewer,
        note: options.note,
        text,
      });
      process.stderr.write(
        `${options.source} attested by ${reviewer}. It is citable_attested and drafts mark it [attested].` +
          (text ? ` ${text.trim().length} characters of text stored for quote checks.` : '') +
          '\n',
      );
    } catch (error) {
      if (error instanceof AttestationError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('queue [project]')
  .description('List held sentences and restore or accept them')
  .option('--draft <id>', 'draft id (default: latest)')
  .option('--run <run-id>', 'latest draft for a run')
  .option('--restore <sentence-id>', 'restore a held sentence')
  .option('--drop <sentence-id>', 'accept the hold')
  .option('--reviewer <name>', 'reviewer for the override')
  .option('--rationale <text>', 'override rationale')
  .option('--format <format>', 'table or json', 'table')
  .option('--out <file>', 'write output to a file')
  .action(async (projectArg: string | undefined, options: QueueCliOptions) => {
    const format = parseFormat(options.format, ['table', 'json']);
    if (options.restore && options.drop) {
      throw new UsageError('Choose --restore or --drop, not both');
    }

    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      let row = options.draft
        ? getDraft(project.db, options.draft)
        : getLatestDraft(project.db, options.run);
      if (!row) {
        throw new UsageError('No draft found. Run `winnow review` first.');
      }

      const reviewer = options.reviewer?.trim() || userInfo().username;

      if (options.restore || options.drop) {
        const sentenceId = options.restore ?? options.drop!;
        const result = options.restore
          ? restoreHeldSentence(project.db, {
              draftId: row.id,
              sentenceId,
              reviewer,
              rationale: options.rationale,
            })
          : dropHeldSentence(project.db, {
              draftId: row.id,
              sentenceId,
              reviewer,
              rationale: options.rationale,
            });
        process.stderr.write(
          `${options.restore ? 'restored' : 'dropped'} ${sentenceId}; new draft ${result.draft.id}\n`,
        );
        row = result.draft;
      }

      const { draft } = loadDraftSnapshot(row);
      const held = heldSentences(draft);
      const output =
        format === 'json'
          ? formatQueueJson(row, draft, held)
          : formatQueueTable(row, draft, held);
      await emit(output, options.out);
      process.exitCode = 0;
    } catch (error) {
      if (error instanceof QueueError) throw new UsageError(error.message);
      if (error instanceof CitationError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('export [project]')
  .description('Export sources, evidence or a stored draft')
  .option('--run <run-id>', 'run to export (default: latest completed)')
  .option('--draft <id>', 'draft to export (default: latest)')
  .option('--kind <kind>', 'sources, evidence or draft (default: sources, or draft with --draft)')
  .option('--fields <list>', 'comma-separated evidence fields', DEFAULT_FIELDS.join(','))
  .option('--all', 'include unselected sources')
  .option('--format <format>', 'format for the selected kind (drafts: markdown, json or docx)')
  .option('--out <file>', 'write output to a file (required for --format docx)')
  .action(async (projectArg: string | undefined, options: ExportCliOptions) => {
    const kind = parseFormat(
      options.kind ?? (options.draft ? 'draft' : 'sources'),
      ['sources', 'evidence', 'draft'],
    );
    if (kind !== 'draft' && options.draft) {
      throw new UsageError('--draft is only valid with --kind draft');
    }

    const defaultFormat =
      kind === 'sources' ? 'json' : kind === 'evidence' ? 'csv' : 'markdown';
    const allowed =
      kind === 'sources'
        ? ['table', 'json', 'csv', 'bibtex', 'csl']
        : kind === 'evidence'
          ? ['table', 'json', 'csv']
          : ['markdown', 'json', 'docx'];
    const format = parseFormat(options.format ?? defaultFormat, allowed);
    if (format === 'docx' && !options.out) {
      throw new UsageError('--format docx writes a binary file; pass --out <file.docx>');
    }

    const root = await requireProjectRoot(projectArg);
    const project = await openProject(root);

    try {
      if (kind === 'draft') {
        const row = options.draft
          ? getDraft(project.db, options.draft)
          : getLatestDraft(project.db, options.run);
        if (!row) {
          throw new UsageError(
            options.draft
              ? `Draft not found: ${options.draft}`
              : 'No draft found. Run `winnow review` or `winnow argue` first.',
          );
        }
        if (options.run && row.run_id && row.run_id !== options.run) {
          throw new UsageError(
            `Draft ${row.id} belongs to run ${row.run_id}, not ${options.run}`,
          );
        }

        if (format === 'docx') {
          const absolute = path.resolve(options.out!);
          await mkdir(path.dirname(absolute), { recursive: true });
          await writeFile(absolute, markdownToDocx(row.markdown));
          process.exitCode = 0;
          return;
        }

        let output: string;
        if (format === 'json') {
          let structured: StructuredDraft;
          try {
            structured = JSON.parse(row.structured_json) as StructuredDraft;
          } catch {
            throw new UsageError(`Draft ${row.id} has invalid structured data`);
          }
          output = formatDraftJson(structured);
        } else {
          output = row.markdown;
        }
        await emit(output, options.out);
        process.exitCode = 0;
        return;
      }

      const runId = options.run ?? getLatestRun(project.db)?.id;
      if (!runId) {
        throw new UsageError(
          'No completed run found. Run `winnow search` first.',
        );
      }
      const run = getRun(project.db, runId);
      if (!run) {
        throw new UsageError(`Run not found: ${runId}`);
      }

      if (kind === 'sources') {
        const stored = loadRunSources(project.db, runId);
        const ranked: RankedSource[] = stored.map((item) => ({
          ...item,
          citability: citability(item.verification),
        }));
        const scoped = options.all
          ? ranked
          : ranked.filter((item) => item.selected);
        const counts = runSourceCounts(project.db, runId);
        const output = formatSourcesExport(
          format as 'table' | 'json' | 'csv' | 'bibtex' | 'csl',
          {
            runId: run.id,
            query: run.query,
            startedAt: run.started_at,
            finishedAt: run.finished_at,
            identified: counts.identified,
            deduplicated: counts.deduplicated,
            failures: runFailures(run),
            ranked,
            selected: scoped,
          },
        );
        await emit(output, options.out);
        process.exitCode = ranked.length === 0 ? 3 : 0;
        return;
      }

      const fields = parseFields(options.fields);
      const summary = loadExtractionState(project.db, runId, fields);
      const output = renderExtractionOutput(format, summary);
      await emit(output, options.out);
      if (format === 'csv' || options.out) {
        process.stderr.write(extractionCountsLine(summary));
      }
      process.exitCode = summary.counts.included === 0 ? 3 : 0;
    } catch (error) {
      if (error instanceof ExtractionError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('verify <target>')
  .description('Verify a DOI, or every DOI found in a text file')
  .option('--format <format>', 'table or json', 'table')
  .option('--out <file>', 'write output to a file')
  .option('--no-links', 'skip landing-page probes')
  .option('--mailto <email>', 'polite-pool email for scholarly APIs')
  .action(async (target: string, options: VerifyCliOptions) => {
    const format = parseFormat(options.format, ['table', 'json']);
    const dois = await targetsFrom(target);
    const results: Array<{ doi: string } & VerifiedDoi> = [];

    for (const doi of dois) {
      const { record, work } = await verifyDoi(doi, {
        mailto: options.mailto,
        checkLinks: options.links,
      });
      results.push({ doi, record, work });
    }

    const output =
      format === 'json'
        ? `${JSON.stringify(
            results.map((item) => ({
              doi: item.doi,
              citability: citability(item.record),
              verification: item.record,
              work: item.work,
            })),
            null,
            2,
          )}\n`
        : renderVerifyTable(results);

    await emit(output, options.out);
    if (options.out) {
      process.stderr.write(`wrote ${options.out}\n`);
    }

    const incomplete = results.some(
      (item) => item.record.completeness.status === 'incomplete',
    );
    const citable = results.some((item) => isCitable(citability(item.record)));
    if (incomplete) process.exitCode = 1;
    else if (!citable) process.exitCode = 3;
    else process.exitCode = 0;
  });

program
  .command('replay <runId>')
  .description('Re-derive deterministic outputs from stored payloads and compare hashes')
  .option('--project <path>', 'project directory or name (default: nearest project)')
  .action(async (runId: string, options: { project?: string }) => {
    const root = await requireProjectRoot(options.project);
    const project = await openProject(root);
    try {
      const result = await replayRun(project.db, project.root, runId);
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      process.exitCode = result.ok ? 0 : 1;
    } finally {
      project.db.close();
    }
  });

program
  .command('rerun <runId>')
  .description('Re-execute a run live and report drift')
  .option('--project <path>', 'project directory or name (default: nearest project)')
  .option('--live', 'run the live retrieval and comparison')
  .option('--diff', 'list each added, removed or changed source')
  .option('--format <format>', 'text or json', 'text')
  .action(async (runId: string, options: RerunCliOptions) => {
    if (!options.live) {
      throw new UsageError(
        'Use --live to re-execute; `winnow replay` re-derives from stored payloads.',
      );
    }
    const format = parseFormat(options.format, ['text', 'json']);
    const root = await requireProjectRoot(options.project);
    const project = await openProject(root);

    try {
      const result = await rerunRun(project.db, runId, {
        apiKey: process.env.SEMANTIC_SCHOLAR_API_KEY,
      });
      const output =
        format === 'json'
          ? `${JSON.stringify(result, null, 2)}\n`
          : formatRerunReport(result, { diff: options.diff === true });
      process.stdout.write(output);

      if (result.failures.length) process.exitCode = 1;
      else if (result.liveCount === 0) process.exitCode = 3;
      else process.exitCode = 0;
    } catch (error) {
      if (error instanceof RerunError) throw new UsageError(error.message);
      throw error;
    } finally {
      project.db.close();
    }
  });

program
  .command('doctor')
  .description('Check providers, network, model and keys')
  .option('--project <path>', 'project directory or name (default: nearest project)')
  .option(
    '--base-url <url>',
    'OpenAI-compatible model endpoint',
    'http://localhost:11434/v1',
  )
  .option('--model <name>', 'model name to check')
  .option('--mailto <email>', 'polite-pool email for provider checks')
  .option('--offline', 'skip provider and model network checks')
  .option('--format <format>', 'text or json', 'text')
  .option('--out <file>', 'write output to a file')
  .action(async (options: DoctorCliOptions) => {
    const format = parseFormat(options.format, ['text', 'json']);
    const root = await resolveProjectRoot(options.project);
    const report = await runDoctor({
      projectRoot: root ?? undefined,
      baseUrl: options.baseUrl,
      model: options.model,
      mailto: options.mailto,
      offline: options.offline === true,
    });

    const output =
      format === 'json'
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatDoctorReport(report);
    await emit(output, options.out);
    process.exitCode = report.ok ? 0 : 1;
  });

const projectCommand = program
  .command('project')
  .description('Manage a project folder');

projectCommand
  .command('export <project>')
  .description('Write a portable archive of a project')
  .option('--out <file>', 'archive path (required)')
  .action(async (projectArg: string, options: ProjectExportCliOptions) => {
    if (!options.out) throw new UsageError('--out is required');
    const root = await requireProjectRoot(projectArg);
    const outPath = path.resolve(options.out);
    if (isInside(root, outPath)) {
      throw new UsageError('--out must be outside the project folder');
    }

    await mkdir(path.dirname(outPath), { recursive: true });

    const exportProject = await openProject(root);
    try {
      recordAuditEvent(exportProject.db, {
        runId: null,
        actor: 'user',
        action: 'project_export',
        payload: { archive: outPath },
      });
    } finally {
      exportProject.db.close();
    }

    await createTar(
      {
        gzip: true,
        file: outPath,
        cwd: path.dirname(root),
      },
      [path.basename(root) || 'project'],
    );
    process.stdout.write(`Exported ${root} to ${outPath}\n`);
  });

projectCommand
  .command('delete <project>')
  .description('Delete a project folder and its local data')
  .option('--purge', 'delete the project folder')
  .option('--yes', 'skip the confirmation prompt')
  .action(async (projectArg: string, options: ProjectDeleteCliOptions) => {
    if (!options.purge) {
      throw new UsageError('Use --purge to delete the project');
    }
    const root = await requireProjectRoot(projectArg);

    if (!options.yes) {
      if (!process.stdin.isTTY) {
        throw new UsageError(
          '--yes is required when not running in a terminal',
        );
      }
      const rl = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        const answer = (
          await rl.question(`Delete ${root} and all local data? [y/N] `)
        )
          .trim()
          .toLowerCase();
        if (answer !== 'y' && answer !== 'yes') {
          process.stdout.write('Cancelled.\n');
          return;
        }
      } finally {
        rl.close();
      }
    }

    await rm(root, { recursive: true, force: true });
    process.stdout.write(`Deleted ${root}\n`);
  });

const cacheCommand = program
  .command('cache')
  .description('Manage local caches');

cacheCommand
  .command('purge')
  .description('Delete stored payloads without deleting project metadata')
  .option('--project <path>', 'project directory or name (default: nearest project)')
  .action(async (options: CachePurgeCliOptions) => {
    const root = await requireProjectRoot(options.project);
    const payloadsDir = path.join(root, 'payloads');

    let count = 0;
    try {
      const entries = await readdir(payloadsDir);
      count = entries.filter((name) => !name.startsWith('.')).length;
    } catch {
      count = 0;
    }

    await rm(payloadsDir, { recursive: true, force: true });
    await mkdir(payloadsDir, { recursive: true });

    const cacheProject = await openProject(root);
    try {
      recordAuditEvent(cacheProject.db, {
        runId: null,
        actor: 'user',
        action: 'cache_purge',
        payload: { count },
      });
    } finally {
      cacheProject.db.close();
    }

    process.stdout.write(
      `Purged ${count} payload file(s) from ${payloadsDir}\n`,
    );
    process.stdout.write(
      'Database rows were kept; replay will report missing payloads.\n',
    );
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  clearModelProgress();
  if (error instanceof UsageError) {
    process.stderr.write(`winnow: ${error.message}\n`);
    process.exitCode = 2;
    return;
  }
  process.stderr.write(
    `winnow: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});

async function briefMode(file: string): Promise<string | undefined> {
  try {
    return (await readBrief(file)).brief.mode;
  } catch (error) {
    if (error instanceof BriefError) throw new UsageError(error.message);
    throw error;
  }
}

async function runArgue(
  projectArg: string | undefined,
  options: ArgueCliOptions,
): Promise<void> {
  const format = parseFormat(options.format, ['markdown', 'json']);
  const writer = parseFormat(options.writer ?? 'template', [
    'template',
    'model',
  ]);
  const modelOptions =
    writer === 'model' ? modelEndpointOptions(options) : undefined;
  const supportModelOptions = options.support
    ? modelEndpointOptions({
        model: options.supportModel ?? options.model,
        baseUrl: options.baseUrl,
        allowRemoteModel: options.allowRemoteModel,
        modelTimeout: options.modelTimeout,
        think: options.think,
      })
    : undefined;
  const { style, xml: styleXml } = await resolveCitationStyle(options);
  const fields = parseFields(options.fields);
  const root = await requireProjectRoot(projectArg);
  const project = await openProject(root);

  try {
    let brief;
    if (options.brief) {
      try {
        const parsed = await readBrief(options.brief);
        brief = parsed.brief;
        for (const warning of parsed.warnings) {
          process.stderr.write(
            `winnow: ${warning.field}: ${warning.message}\n`,
          );
        }
        saveBrief(project.db, brief);
      } catch (error) {
        if (error instanceof BriefError) throw new UsageError(error.message);
        throw error;
      }
    }

    const thesis = (options.thesis ?? brief?.thesis ?? '').trim();
    if (!thesis) {
      throw new UsageError(
        'Argue needs a thesis. Pass --thesis or use a brief with a thesis.',
      );
    }

    let runId = options.run;
    if (!runId) {
      const latest = getLatestRun(project.db);
      if (!latest) {
        throw new UsageError(
          'No completed run found. Run `winnow search` first.',
        );
      }
      runId = latest.id;
    }

    const bundle = buildArgumentBundle(project.db, runId, thesis, fields, {
      allowSuggested: options.allowSuggested === true,
    });
    if (!bundle.sources.some((source) => source.stance)) {
      throw new UsageError(
        'No stance labels for this thesis. Run `winnow stance --thesis "..." --suggest` first.',
      );
    }

    const remoteModel =
      modelOptions && !isLocalBaseUrl(modelOptions.baseUrl)
        ? modelOptions
        : supportModelOptions &&
            !isLocalBaseUrl(supportModelOptions.baseUrl)
          ? supportModelOptions
          : null;
    if (remoteModel) {
      process.stderr.write(
        `winnow: sending ${bundle.claims.length} claims from ` +
          `${bundle.sources.length} sources to ${hostOf(remoteModel.baseUrl)}\n`,
      );
    }

    if (modelOptions) {
      await recordModelArtifactFor(project.db, runId, modelOptions);
    }
    if (
      supportModelOptions &&
      supportModelOptions.model !== modelOptions?.model
    ) {
      await recordModelArtifactFor(project.db, runId, supportModelOptions);
    }

    const map = buildArgumentMap(bundle, thesis);
    const raw = modelOptions
      ? await generateModelDraft(bundle, {
          ...modelOptions,
          mode: 'argue',
          thesis,
        })
      : generateArgumentDraft(bundle, thesis, map);
    if (modelOptions) raw.argumentMap = map;
    clearModelProgress();
    let checked = checkDraft(bundle, raw);
    if (supportModelOptions) {
      const outcome = await applySupportCheck(
        checked,
        bundle,
        supportModelOptions,
      );
      clearModelProgress();
      checked = outcome.draft;
      if (outcome.failed) {
        process.stderr.write(
          `winnow: support check failed for ${outcome.failed} sentence(s)\n`,
        );
      }
    }
    checked.fields = fields;
    checked.citationStyle = style;
    checked.citationStyleXml = styleXml;
    const markdown = renderDraftMarkdown(bundle, checked, style);

    let draftId: string | null = null;
    if (options.save) {
      const row = saveDraft(project.db, {
        runId,
        mode: checked.mode,
        writer: checked.writer,
        model: modelOptions?.model,
        markdown,
        structured: checked,
        bundle,
        basis: checked.basis,
      });
      draftId = row.id;
    }

    if (remoteModel) {
      recordAuditEvent(project.db, {
        runId,
        actor: 'user',
        action: 'remote_model_consent',
        payload: {
          draftId,
          host: hostOf(remoteModel.baseUrl),
          claims: bundle.claims.length,
          sources: bundle.sources.length,
          writer,
          support: Boolean(options.support),
        },
      });
    }

    const output = format === 'json' ? formatDraftJson(checked) : markdown;
    await emit(output, options.out);
    process.stderr.write(reviewSummary(checked, draftId));
    process.exitCode = 0;
  } catch (error) {
    if (error instanceof StanceError) throw new UsageError(error.message);
    if (error instanceof DraftError) throw new UsageError(error.message);
    if (error instanceof ExtractionError) throw new UsageError(error.message);
    if (error instanceof ModelError) throw new UsageError(error.message);
    if (error instanceof CitationError) throw new UsageError(error.message);
    throw error;
  } finally {
    project.db.close();
  }
}

async function resolveProjectRoot(explicit?: string): Promise<string | null> {
  if (explicit) {
    const direct = path.resolve(explicit);
    if (await isProject(direct)) return direct;
    const named = path.resolve(process.cwd(), explicit);
    if (await isProject(named)) return named;
    throw new UsageError(`Not a Winnow project: ${explicit}`);
  }
  return findProject(process.cwd());
}

function collectValues(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function chaseLinksTable(
  result: { sources: RankedSource[]; carried: number },
  foundVia: (item: RankedSource) => string,
): string {
  const rows = result.sources
    .slice(result.carried)
    .map((item) => `${String(item.rank).padStart(4)}  ${foundVia(item)}`)
    .filter((line) => line.trim().length > 4);
  return rows.length ? `\nHow each new source was found:\n${rows.join('\n')}\n` : '';
}

async function requireProjectRoot(explicit?: string): Promise<string> {
  const root = await resolveProjectRoot(explicit);
  if (!root) {
    throw new UsageError('No Winnow project found. Run `winnow init <name>` first.');
  }
  return root;
}

async function isProject(root: string): Promise<boolean> {
  try {
    const info = await stat(path.join(root, '.winnow', 'project.json'));
    return info.isFile();
  } catch {
    return false;
  }
}

function parseFormat(value: string, allowed: string[]): string {
  const clean = value.toLowerCase();
  if (!allowed.includes(clean)) {
    throw new UsageError(`--format must be one of: ${allowed.join(', ')}`);
  }
  return clean;
}

function parseLimit(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new UsageError('--limit must be a positive integer');
  }
  return parsed;
}

function parseYear(value: string | undefined, name: string): number | undefined {
  if (value == null) return undefined;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1000 || parsed > 3000) {
    throw new UsageError(`--${name} must be a four-digit year`);
  }
  return parsed;
}

async function targetsFrom(target: string): Promise<string[]> {
  const direct = target.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').trim();
  if (/^10\.\d{4,9}\//i.test(direct)) return [direct];

  try {
    const info = await stat(target);
    if (!info.isFile()) throw new UsageError(`Not a file: ${target}`);
    const text = await readFile(target, 'utf8');
    const matches = text.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/gi) ?? [];
    const unique = [...new Set(matches.map((doi) => doi.replace(/[.,;]+$/, '').toLowerCase()))];
    if (!unique.length) throw new UsageError(`No DOIs found in ${target}`);
    return unique;
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`Expected a DOI or a readable text file: ${target}`);
  }
}

async function runCounterPass(input: {
  projectRoot: string | null;
  topic: string;
  limit: number;
  providers: string[];
  mailto?: string;
  counterOf: string;
  braveApiKey?: string;
  serperApiKey?: string;
  searxngUrl?: string;
  searchFallbackEnabled?: boolean;
  searchFallbackOrder?: string;
}): Promise<{
  runId: string;
  selectedCount: number;
  failures: SearchResult['failures'];
  payloadFailures: SearchResult['failures'];
  saved: boolean;
}> {
  const result = await searchLiterature(counterQuery(input.topic), {
    limit: input.limit,
    providers: input.providers,
    mailto: input.mailto,
    checkLinks: false,
    braveApiKey: input.braveApiKey,
    serperApiKey: input.serperApiKey,
    searxngUrl: input.searxngUrl,
    searchFallbackEnabled: input.searchFallbackEnabled,
    searchFallbackOrder: input.searchFallbackOrder,
  });

  let saved = false;
  let payloadFailures: SearchResult['failures'] = [];

  if (input.projectRoot) {
    const project = await openProject(input.projectRoot);
    try {
      const snapshot = snapshotForRankedSources(
        result.runId,
        result.query,
        result.sources,
      );
      createRun(project.db, {
        id: result.runId,
        query: result.query,
        config: {
          polarity: 'counter',
          counterOf: input.counterOf,
          topic: input.topic,
          criticalTerms: CRITICAL_TERMS,
          limit: input.limit,
          providers: input.providers.join(','),
          mailto: input.mailto ?? null,
        },
      });
      payloadFailures = await savePayloads(
        project.db,
        project.root,
        result.runId,
        result.payloads,
      );
      saveRunSources(project.db, result.runId, result.query, result.sources);
      finishRun(project.db, result.runId, {
        outputSha256: hashSnapshot(snapshot),
        stages: {
          retrieve:
            result.failures.length || payloadFailures.length ? 'partial' : 'ok',
          verify: 'ok',
          rank: 'ok',
        },
        componentHealth: {
          failed: result.failures.length > 0 || payloadFailures.length > 0,
          failures: [...result.failures, ...payloadFailures],
        },
      });
      recordAuditEvent(project.db, {
        runId: result.runId,
        actor: 'system',
        action: 'counter_search',
        payload: {
          selected: result.selectedCount,
          citable: result.citableCount,
          failures: result.failures,
          payloadFailures: payloadFailures.length,
          counterOf: input.counterOf,
        },
      });
      saved = true;
    } finally {
      project.db.close();
    }
  }

  return {
    runId: result.runId,
    selectedCount: result.selectedCount,
    failures: result.failures,
    payloadFailures,
    saved,
  };
}

async function recordModelArtifactFor(
  db: Parameters<typeof recordModelArtifact>[0],
  runId: string,
  options: { baseUrl: string; model: string },
): Promise<void> {
  const artifact = await verifyModelArtifact({
    baseUrl: options.baseUrl,
    model: options.model,
  });
  const change = recordModelArtifact(db, artifact);
  setRunModel(db, runId, {
    name: artifact.name,
    digest: artifact.digest,
  });
  recordAuditEvent(db, {
    runId,
    actor: 'system',
    action: 'model_artifact',
    payload: {
      name: artifact.name,
      digest: artifact.digest,
      quantization: artifact.quantization,
      source: artifact.source,
      verified: artifact.verified,
      endpoint: artifact.endpoint,
      ...(artifact.error ? { error: artifact.error } : {}),
    },
  });

  if (artifact.verified) {
    process.stderr.write(
      `winnow: model artifact ${artifact.name} ${artifact.digest}` +
        `${artifact.quantization ? ` (${artifact.quantization})` : ''}\n`,
    );
  } else {
    process.stderr.write(
      `winnow: model artifact ${artifact.name} not verified: ` +
        `${artifact.error ?? 'no digest available'}\n`,
    );
  }

  if (change.changed) {
    process.stderr.write(
      `winnow: model artifact ${artifact.name} changed from ` +
        `${change.previousDigest ?? 'unknown'} to ${artifact.digest ?? 'unknown'}\n`,
    );
  }
}

async function savePayloads(
  db: Parameters<typeof savePayload>[0],
  root: string,
  runId: string,
  payloads: RetrievalPayload[],
): Promise<Array<{ provider: string; reason: string; message: string }>> {
  const failures: Array<{
    provider: string;
    reason: string;
    message: string;
  }> = [];

  for (const payload of payloads) {
    try {
      await savePayload(db, root, runId, payload);
    } catch (error) {
      failures.push({
        provider: payload.provider,
        reason: 'unknown',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return failures;
}

function renderSearchOutput(
  format: string,
  result: Awaited<ReturnType<typeof searchLiterature>>,
  selected: RankedSource[],
  abstracts: boolean,
): string {
  switch (format) {
    case 'json':
      return formatSearchJson(result);
    case 'csv':
      return formatCsv(result.sources);
    case 'bibtex':
      return formatBibtex(selected);
    case 'csl':
      return formatCsl(selected);
    default:
      return `${formatTable(result.sources, abstracts)}\n`;
  }
}

function renderScreeningOutput(
  format: string,
  summary: ScreeningSummary,
): string {
  if (format === 'json') return formatScreeningJson(summary);
  if (format === 'csv') return formatScreeningCsv(summary);
  return formatScreeningTable(summary);
}

function screeningCountsLine(summary: ScreeningSummary): string {
  const counts = summary.counts;
  return (
    `screened ${counts.screened}/${counts.deduplicated}; ` +
    `included ${counts.included}, excluded ${counts.excluded}, ` +
    `maybe ${counts.maybe}, undecided ${counts.undecided}, ` +
    `filtered out ${counts.filteredOut}\n`
  );
}

type WinnowDb = Parameters<typeof recordScreeningDecision>[0];

async function runInteractiveScreening(
  db: WinnowDb,
  summary: ScreeningSummary,
  runId: string,
  reviewer: string,
): Promise<void> {
  if (!summary.sources.length) {
    process.stderr.write('Nothing to screen.\n');
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    let index = 0;
    const total = summary.sources.length;

    while (index < total) {
      const state = summary.sources[index]!;
      printScreeningSource(state, index + 1, total);

      const raw = (
        await rl.question(
          'Decision [i]include [c]core [p]peripheral [e]exclude [x]exclude+reason [m]maybe [s]skip [q]quit [?]help: ',
        )
      )
        .trim()
        .toLowerCase();

      if (!raw) {
        index += 1;
        continue;
      }
      if (raw === '?' || raw === 'h' || raw === 'help') {
        printScreeningHelp();
        continue;
      }
      if (raw === 'q' || raw === 'quit') {
        process.stderr.write('stopped\n');
        break;
      }
      if (raw === 's' || raw === 'skip') {
        index += 1;
        continue;
      }

      const save = (
        decision: ScreeningDecision,
        relevance?: ScreeningRelevance,
        reasonCode?: ScreeningReasonCode,
        reason?: string,
      ) => {
        recordScreeningDecision(db, {
          runId,
          sourceId: state.source.id,
          decision,
          relevance,
          reasonCode,
          reason,
          reviewer,
        });
      };

      if (raw === 'i' || raw === 'include') {
        save('include', 'supporting');
      } else if (raw === 'c' || raw === 'core') {
        save('include', 'core');
      } else if (raw === 'p' || raw === 'peripheral') {
        save('include', 'peripheral');
      } else if (raw === 'm' || raw === 'maybe') {
        save('maybe');
      } else if (raw === 'e' || raw === 'exclude') {
        save('exclude');
      } else if (raw === 'x' || raw === 'exclude-reason') {
        const reasonCode = await promptReasonCode(rl);
        if (!reasonCode) continue;
        const note = (await rl.question('Note (optional): ')).trim();
        save('exclude', undefined, reasonCode, note || undefined);
      } else {
        process.stderr.write(`winnow: unknown key ${JSON.stringify(raw)}\n`);
        continue;
      }

      process.stderr.write('saved\n');
      index += 1;
    }
  } catch (error) {
    if (isReadlineAbort(error)) {
      process.stderr.write('stopped\n');
      return;
    }
    throw error;
  } finally {
    rl.close();
  }
}

function isReadlineAbort(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || /aborted|ctrl\+d|sigint/i.test(error.message))
  );
}

function printScreeningSource(
  state: ScreeningState,
  index: number,
  total: number,
): void {
  const year = state.source.year ?? 'n.d.';
  const authors = state.source.authors.slice(0, 3).join(', ');
  const suffix = state.source.authors.length > 3 ? ' et al.' : '';
  const width = Math.min(process.stdout.columns ?? 88, 100);

  process.stdout.write('\n');
  process.stdout.write(
    `[${index}/${total}] rank ${state.rank} · ${state.citability}\n`,
  );
  process.stdout.write(`${state.source.title} (${year})\n`);
  if (authors) {
    process.stdout.write(
      `${authors}${suffix}${state.source.venue ? ` — ${state.source.venue}` : ''}\n`,
    );
  }
  if (state.source.doi) process.stdout.write(`doi:${state.source.doi}\n`);
  if (state.suggestion) {
    const confidence =
      state.suggestion.confidence != null
        ? ` (${state.suggestion.confidence.toFixed(2)})`
        : '';
    process.stdout.write(
      `tool: ${state.suggestion.decision}/${state.suggestion.relevance ?? '-'}${confidence}` +
        `${state.suggestion.rationale ? ` — ${state.suggestion.rationale}` : ''}\n`,
    );
  }
  if (state.decision) {
    const parts: string[] = [state.decision];
    if (state.relevance) parts.push(state.relevance);
    if (state.reasonCode) parts.push(state.reasonCode);
    if (state.reason) parts.push(state.reason);
    process.stdout.write(
      `you: ${parts.join(' / ')}${state.reviewer ? ` — ${state.reviewer}` : ''}\n`,
    );
  }
  if (state.filterFlags.length) {
    process.stdout.write(`flags: ${state.filterFlags.join(', ')}\n`);
  }
  if (state.source.abstract) {
    process.stdout.write(
      `${wrapText(state.source.abstract.slice(0, 1200), width).join('\n')}\n`,
    );
  } else {
    process.stdout.write('No abstract.\n');
  }
}

function printScreeningHelp(): void {
  process.stdout.write(
    'i include (supporting) · c include (core) · p include (peripheral)\n' +
      'e exclude · x exclude with reason code · m maybe · s skip · q quit\n',
  );
}

async function promptReasonCode(
  rl: ReturnType<typeof createInterface>,
): Promise<ScreeningReasonCode | undefined> {
  const options: Array<[string, ScreeningReasonCode]> = [
    ['1', 'off_topic'],
    ['2', 'wrong_population'],
    ['3', 'wrong_method'],
    ['4', 'not_empirical'],
    ['5', 'duplicate'],
    ['6', 'not_accessible'],
    ['7', 'out_of_scope_date'],
    ['8', 'out_of_scope_venue'],
    ['9', 'other'],
  ];

  process.stdout.write(
    'Reason: 1 off-topic  2 wrong population  3 wrong method  4 not empirical\n' +
      '        5 duplicate  6 not accessible  7 date  8 venue  9 other  [Enter] cancel\n',
  );

  const answer = (await rl.question('Reason code: ')).trim().toLowerCase();
  if (!answer) return undefined;
  return options.find(([key]) => key === answer)?.[1];
}

function wrapText(value: string, width: number): string[] {
  const words = value.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  const effective = Math.max(24, width);

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= effective) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function parseFields(value: string | undefined): string[] {
  const fields = (value ?? '')
    .split(',')
    .map((field) => field.trim())
    .filter(Boolean);
  return fields.length ? [...new Set(fields)] : DEFAULT_FIELDS;
}

function renderExtractionOutput(
  format: string,
  summary: ExtractionSummary,
): string {
  if (format === 'json') return formatEvidenceJson(summary);
  if (format === 'csv') return formatEvidenceCsv(summary);
  return formatEvidenceTable(summary);
}

function runFailures(run: RunRow): SearchResult['failures'] {
  try {
    const health = JSON.parse(run.component_health_json) as {
      failures?: unknown;
    };
    return Array.isArray(health.failures)
      ? (health.failures as SearchResult['failures'])
      : [];
  } catch {
    return [];
  }
}

function extractionCountsLine(summary: ExtractionSummary): string {
  const counts = summary.counts;
  return (
    `included ${counts.included}; extracted ${counts.extracted}; ` +
    `complete ${counts.complete}; missing ${counts.missing}\n`
  );
}

type ExtractionDb = Parameters<typeof recordExtraction>[0];

async function runInteractiveExtraction(
  db: ExtractionDb,
  summary: ExtractionSummary,
  runId: string,
  reviewer: string,
): Promise<void> {
  if (!summary.rows.length) {
    process.stderr.write('No human-confirmed includes to extract.\n');
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    let sourceIndex = 0;

    while (sourceIndex < summary.rows.length) {
      const row = summary.rows[sourceIndex]!;
      const width = Math.min(process.stdout.columns ?? 88, 100);

      process.stdout.write(
        `\n[${sourceIndex + 1}/${summary.rows.length}] ${row.source.title} (${row.source.year ?? 'n.d.'})\n`,
      );
      if (row.source.doi) process.stdout.write(`doi:${row.source.doi}\n`);
      if (row.source.abstract) {
        process.stdout.write(
          `${wrapText(row.source.abstract.slice(0, 600), width).join('\n')}\n`,
        );
      }

      let quit = false;

      for (const field of summary.fields) {
        const confirmed = row.values[field];
        const suggestion = row.suggestions[field];

        if (confirmed) {
          process.stdout.write(
            `\n${field}: confirmed — ${trimText(confirmed, 220)}\n`,
          );
          const answer = (
            await rl.question('[Enter] keep · e edit · s skip · q quit: ')
          )
            .trim()
            .toLowerCase();

          if (answer === 'q' || answer === 'quit') {
            quit = true;
            break;
          }
          if (!answer || answer === 's' || answer === 'skip') continue;
          if (answer === 'e' || answer === 'edit') {
            const value = (await rl.question(`${field} value: `)).trim();
            if (!value) continue;
            const quote =
              field === 'quote'
                ? value
                : (await rl.question('quote (optional): ')).trim();
            recordExtraction(db, {
              runId,
              sourceId: row.source.id,
              field,
              value,
              quote: quote || undefined,
              reviewer,
            });
            process.stderr.write('saved\n');
          }
          continue;
        }

        if (suggestion) {
          process.stdout.write(
            `\n${field}: [suggested] ${trimText(suggestion.value, 220)}` +
              `${suggestion.confidence != null ? ` (${suggestion.confidence.toFixed(2)})` : ''}\n`,
          );
          const answer = (
            await rl.question('[Enter] accept · e edit · s skip · q quit: ')
          )
            .trim()
            .toLowerCase();

          if (answer === 'q' || answer === 'quit') {
            quit = true;
            break;
          }
          if (answer === 's' || answer === 'skip') continue;
          if (answer === 'e' || answer === 'edit') {
            const value = (await rl.question(`${field} value: `)).trim();
            if (!value) continue;
            const quote =
              field === 'quote'
                ? value
                : (await rl.question('quote (optional): ')).trim();
            recordExtraction(db, {
              runId,
              sourceId: row.source.id,
              field,
              value,
              quote: quote || undefined,
              reviewer,
            });
          } else {
            recordExtraction(db, {
              runId,
              sourceId: row.source.id,
              field,
              value: suggestion.value,
              quote: suggestion.quote,
              location: suggestion.location,
              reviewer,
            });
          }
          process.stderr.write('saved\n');
          continue;
        }

        const value = (
          await rl.question(`\n${field} (Enter to skip, q to quit): `)
        ).trim();
        if (value === 'q' || value === 'quit') {
          quit = true;
          break;
        }
        if (!value) continue;
        const quote =
          field === 'quote'
            ? value
            : (await rl.question('quote (optional): ')).trim();
        recordExtraction(db, {
          runId,
          sourceId: row.source.id,
          field,
          value,
          quote: quote || undefined,
          reviewer,
        });
        process.stderr.write('saved\n');
      }

      if (quit) {
        process.stderr.write('stopped\n');
        break;
      }
      sourceIndex += 1;
    }
  } catch (error) {
    if (isReadlineAbort(error)) {
      process.stderr.write('stopped\n');
      return;
    }
    throw error;
  } finally {
    rl.close();
  }
}

function trimText(value: string, length: number): string {
  const clean = value.trim();
  return clean.length <= length ? clean : `${clean.slice(0, length - 1)}…`;
}

function reviewSummary(draft: StructuredDraft, draftId: string | null): string {
  const kept = draft.sentences.filter((item) => item.status === 'kept').length;
  const marked = draft.sentences.filter(
    (item) => item.status === 'kept_marked',
  ).length;
  const held = draft.sentences.filter((item) => item.status === 'held').length;
  const dropped = draft.sentences.filter(
    (item) => item.status === 'dropped',
  ).length;
  return `kept ${kept}, marked ${marked}, held ${held}, dropped ${dropped}, claims ${draft.basis.claims}${
    draftId ? `; draft ${draftId}` : ''
  }\n`;
}

async function resolveCitationStyle(options: {
  style?: string;
  csl?: string;
}): Promise<{ style: string; xml?: string }> {
  if (!options.csl) {
    return { style: normaliseStyle(options.style ?? 'apa') };
  }
  if (options.style && options.style !== 'apa') {
    throw new UsageError('Use --style or --csl, not both');
  }

  let xml: string;
  try {
    xml = await readFile(options.csl, 'utf8');
  } catch (error) {
    throw new UsageError(
      `Cannot read CSL file: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const name = `custom-${shortHash(xml).slice(0, 8)}`;
  try {
    registerCslStyle(name, xml);
  } catch (error) {
    if (error instanceof CitationError) throw new UsageError(error.message);
    throw error;
  }
  return { style: name, xml };
}

function modelEndpointOptions(options: {
  model?: string;
  baseUrl?: string;
  allowRemoteModel?: boolean;
  modelTimeout?: string;
  think?: boolean;
}): {
  baseUrl: string;
  model: string;
  apiKey?: string;
  idleTimeoutMs?: number;
  think: boolean;
  onProgress?: (progress: ModelProgress) => void;
} {
  if (!options.model?.trim()) {
    throw new UsageError(
      '--writer model requires --model, e.g. --model qwen3:8b',
    );
  }
  const baseUrl =
    options.baseUrl?.trim() || 'http://localhost:11434/v1';
  if (!isLocalBaseUrl(baseUrl) && !options.allowRemoteModel) {
    throw new UsageError(
      `Refusing to send model data to ${hostOf(baseUrl)}. ` +
        'Re-run with --allow-remote-model to consent.',
    );
  }
  const apiKey =
    process.env.WINNOW_MODEL_API_KEY ?? process.env.OPENAI_API_KEY;
  const idleTimeoutMs = parseModelTimeout(
    options.modelTimeout ?? process.env.WINNOW_MODEL_TIMEOUT,
  );
  return {
    baseUrl,
    model: options.model.trim(),
    ...(apiKey ? { apiKey } : {}),
    ...(idleTimeoutMs ? { idleTimeoutMs } : {}),
    think: options.think === true,
    ...(process.stderr.isTTY ? { onProgress: modelProgressReporter() } : {}),
  };
}

function parseModelTimeout(value: string | undefined): number | undefined {
  if (value === undefined || !value.trim()) return undefined;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new UsageError(
      `Model timeout must be a positive number of seconds, got ${JSON.stringify(value)}`,
    );
  }
  return Math.round(seconds * 1000);
}

function clearModelProgress(): void {
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
}

function modelProgressReporter(): (progress: ModelProgress) => void {
  let last = 0;
  return (progress) => {
    const now = Date.now();
    if (now - last < 250) return;
    last = now;
    const seconds = Math.round(progress.elapsedMs / 1000);
    process.stderr.write(
      `\rwinnow: model ${progress.phase}… ${progress.chunks} tokens, ${seconds}s\x1b[K`,
    );
  };
}

function isLocalBaseUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname;
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local')
    );
  } catch {
    return false;
  }
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

function stanceCountsLine(summary: StanceSummary): string {
  const counts = summary.counts;
  return (
    `supports ${counts.supports}, opposes ${counts.opposes}, ` +
    `mixed ${counts.mixed}, unclear ${counts.unclear}, ` +
    `unlabelled ${counts.unlabelled}\n`
  );
}

async function runInteractiveStance(
  db: WinnowDb,
  summary: StanceSummary,
  runId: string,
  thesis: string,
  reviewer: string,
): Promise<void> {
  if (!summary.sources.length) {
    process.stderr.write('Nothing to label.\n');
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    let index = 0;
    const total = summary.sources.length;

    while (index < total) {
      const item = summary.sources[index]!;
      printStanceSource(item, index + 1, total);

      const raw = (
        await rl.question(
          'Stance [s]upports [o]pposes [m]ixed [u]nclear [k]skip [q]quit: ',
        )
      )
        .trim()
        .toLowerCase();

      if (!raw || raw === 'k' || raw === 'skip') {
        index += 1;
        continue;
      }
      if (raw === 'q' || raw === 'quit') {
        process.stderr.write('stopped\n');
        break;
      }

      const label =
        raw === 's' || raw === 'supports'
          ? 'supports'
          : raw === 'o' || raw === 'opposes'
            ? 'opposes'
            : raw === 'm' || raw === 'mixed'
              ? 'mixed'
              : raw === 'u' || raw === 'unclear'
                ? 'unclear'
                : undefined;
      if (!label) {
        process.stderr.write(`winnow: unknown key ${JSON.stringify(raw)}\n`);
        continue;
      }

      recordStanceDecision(db, {
        runId,
        sourceId: item.source.id,
        thesis,
        label,
        quote: item.suggestion?.quote,
        rationale: item.suggestion?.rationale,
        reviewer,
      });
      process.stderr.write('saved\n');
      index += 1;
    }
  } catch (error) {
    if (isReadlineAbort(error)) {
      process.stderr.write('stopped\n');
      return;
    }
    throw error;
  } finally {
    rl.close();
  }
}

function printStanceSource(
  item: StanceState,
  index: number,
  total: number,
): void {
  const width = Math.min(process.stdout.columns ?? 88, 100);
  process.stdout.write(
    `\n[${index}/${total}] ${item.source.title} (${item.source.year ?? 'n.d.'})\n`,
  );
  if (item.source.doi) process.stdout.write(`doi:${item.source.doi}\n`);
  process.stdout.write(
    `decision: ${item.decision ?? 'undecided'} · current: ${item.stance ?? 'unlabelled'}\n`,
  );
  if (item.suggestion) {
    process.stdout.write(
      `tool: ${item.suggestion.label}${item.suggestion.confidence != null ? ` (${item.suggestion.confidence.toFixed(2)})` : ''}` +
        `${item.suggestion.rationale ? ` — ${item.suggestion.rationale}` : ''}\n`,
    );
  }
  if (item.source.abstract) {
    process.stdout.write(
      `${wrapText(item.source.abstract.slice(0, 600), width).join('\n')}\n`,
    );
  } else {
    process.stdout.write('No abstract.\n');
  }
}

function renderVerifyTable(
  results: Array<{ doi: string; record: VerificationRecord; work: unknown }>,
): string {
  const rows = results.map((item) => {
    const value = citability(item.record);
    return [
      truncate(item.doi, 36),
      item.record.identity,
      item.record.matchCategory,
      item.record.integrity.join(';'),
      item.record.linkStatus,
      value,
    ];
  });
  const headers = ['DOI', 'IDENTITY', 'MATCH', 'INTEGRITY', 'LINK', 'CITABILITY'];
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index]!.length)),
  );
  const line = (cells: string[]) =>
    cells.map((cell, index) => cell.padEnd(widths[index]!)).join('  ').trimEnd();

  return [
    line(headers),
    widths.map((width) => '-'.repeat(width)).join('  '),
    ...rows.map(line),
    '',
  ].join('\n');
}

function emitSearchSummary(
  result: Awaited<ReturnType<typeof searchLiterature>>,
  savedPath: string | null,
  out?: string,
): void {
  const destination = out ? `wrote ${out}` : savedPath ? `saved in ${savedPath}` : 'not saved';
  process.stderr.write(
    `${result.retrieved} retrieved, ${result.unique} unique, ` +
      `${result.selectedCount} selected, ${result.citableCount} citable; ` +
      `run ${result.runId} (${destination})\n`,
  );
  if (result.failures.length) {
    process.stderr.write(
      `provider failures: ${result.failures
        .map((failure) => `${failure.provider} (${failure.reason})`)
        .join(', ')}\n`,
    );
  }
}

async function emit(text: string, out?: string): Promise<void> {
  const content = text.endsWith('\n') ? text : `${text}\n`;
  if (out) {
    const absolute = path.resolve(out);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, content, 'utf8');
    return;
  }
  process.stdout.write(content);
}

function truncate(value: string, length: number): string {
  if (value.length <= length) return value;
  return `${value.slice(0, Math.max(0, length - 1))}…`;
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  );
}
