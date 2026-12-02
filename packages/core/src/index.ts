export type * from './types.js';

export {
  citability,
  isCitable,
  citabilityNote,
} from './verification/citability.js';
export { verifyDoi, verifySource, type VerifyOptions, type VerifiedDoi } from './verification/cite-sight-adapter.js';

export { retrieve, matchesType, normaliseSourceType, type RetrieveOptions } from './retrieval/index.js';
export { retrieveOpenAlex, abstractFromInvertedIndex, normaliseOpenAlexBody } from './retrieval/openalex.js';
export { retrieveCrossref, normaliseCrossrefBody } from './retrieval/crossref.js';
export {
  fetchCitationCandidates,
  fetchReferenceCandidates,
  sampleCitationCandidates,
  hasCriticalContext,
  normaliseSemanticScholarBody,
  type CitationChaseOptions,
  type CitationChaseProviderResult,
} from './retrieval/semanticScholar.js';

export { dedupeCandidates } from './pipeline/dedupe.js';
export { rankCandidates } from './pipeline/rank.js';
export { searchLiterature, CRITICAL_TERMS, counterQuery } from './pipeline/search.js';
export { runCitationChase } from './pipeline/citation-chase.js';
export {
  runChase,
  describeChaseLinks,
  type ChaseDirection,
  type ChaseLink,
  type ChaseOptions,
  type ChaseResult,
  type ChaseSeedReport,
  type ChaseProgress,
  ChaseCancelled,
} from './pipeline/chase.js';
export {
  includedSources,
  saveChaseRun,
  chaseRunInfo,
  type ChaseRunInfo,
  type SaveChaseRunInput,
  type SavedChaseRun,
} from './project/chaseRun.js';
export {
  attestable,
  attestSource,
  withdrawAttestation,
  AttestationError,
  type AttestInput,
} from './project/attest.js';

export {
  loadScreeningState,
  countScreening,
  importScreeningDecisions,
  parseScreeningDecisions,
  detectScreeningFormat,
  formatScreeningTable,
  formatScreeningJson,
  formatScreeningCsv,
  filterFlagsFor,
  ScreeningError,
  type ScreeningState,
  type ScreeningCounts,
  type ScreeningSummary,
  type ScreeningDecisionInput,
  type ScreeningImportResult,
  type ScreeningSuggestion,
  type ScreeningOptions,
} from './screening/screening.js';
export {
  suggestScreening,
  type ScreeningSuggestionDraft,
} from './screening/suggest.js';

export {
  DEFAULT_FIELDS,
  loadExtractionState,
  countExtraction,
  suggestExtraction,
  recordExtraction,
  importExtractionValues,
  parseExtractionValues,
  detectExtractionFormat,
  formatEvidenceTable,
  formatEvidenceJson,
  formatEvidenceCsv,
  ExtractionError,
  type ExtractionSuggestion,
  type ExtractionSuggestionDraft,
  type EvidenceRow,
  type ExtractionCounts,
  type ExtractionSummary,
  type ExtractionValueInput,
  type ExtractionImportResult,
} from './extraction/extraction.js';

export {
  buildEvidenceBundle,
  generateTemplateDraft,
  buildArgumentBundle,
  buildArgumentMap,
  generateArgumentDraft,
  checkDraft,
  renderDraftMarkdown,
  formatDraftJson,
  DraftError,
  type DraftSentenceType,
  type DraftStatus,
  type DraftQuote,
  type DraftCoverage,
  type DraftCheckResult,
  type DraftSentence,
  type SupportLabel,
  type SupportResult,
  type SentenceOverride,
  type EvidenceClaim,
  type EvidenceSource,
  type EvidenceBundle,
  type StructuredDraft,
  type ArgumentNode,
  type ArgumentMap,
} from './drafting/drafting.js';

export {
  loadStanceState,
  countStances,
  suggestStance,
  recordStanceDecision,
  recordStanceSuggestionFor,
  importStances,
  parseStances,
  detectStanceFormat,
  formatStanceTable,
  formatStanceJson,
  formatStanceCsv,
  normaliseThesis,
  thesisHash,
  StanceError,
  type StanceSuggestion,
  type StanceSuggestionDraft,
  type StanceState,
  type StanceCounts,
  type StanceSummary,
  type StanceInput,
  type StanceImportResult,
} from './stance/stance.js';

export {
  chatJson,
  parseJsonContent,
  ModelError,
  DEFAULT_MODEL_IDLE_TIMEOUT_MS,
  DEFAULT_MODEL_TIMEOUT_MS,
  contextTokensFor,
  type ModelClientOptions,
  type ModelProgress,
  type ChatMessage,
} from './model/client.js';
export {
  verifyModelArtifact,
  type VerifyModelArtifactOptions,
} from './model/artifact.js';
export {
  generateModelDraft,
  buildModelMessages,
  parseModelDraft,
  type ModelWriterOptions,
} from './model/writer.js';
export {
  applySupportCheck,
  buildSupportMessages,
  type SupportCheckOutcome,
} from './model/support.js';

export {
  loadDraftSnapshot,
  heldSentences,
  restoreHeldSentence,
  dropHeldSentence,
  formatQueueTable,
  formatQueueJson,
  QueueError,
  type RestoreResult,
} from './queue/queue.js';

export {
  parseBrief,
  readBrief,
  briefId,
  formatBriefSummary,
  formatBriefJson,
  BriefError,
  type Brief,
  type BriefMode,
  type BriefFilters,
  type BriefCriteria,
  type BriefScope,
  type BriefWarning,
  type ParsedBrief,
} from './brief/brief.js';

export {
  initProject,
  findProject,
  openProject,
  projectPaths,
  SCHEMA_VERSION,
  type ProjectMeta,
  type OpenProject,
} from './project/project.js';
export {
  migrate,
  createRun,
  savePayload,
  saveRunSources,
  saveBrief,
  finishRun,
  getRun,
  getLatestRun,
  getPayloads,
  loadRunSources,
  recordAttestation,
  getAttestation,
  getStoredVerification,
  applyAttestation,
  type AttestationRow,
  readPayload,
  recordModelArtifact,
  getModelArtifact,
  setRunModel,
  recomputeCitability,
  getCurrentScreening,
  recordScreeningDecision,
  recordScreeningSuggestion,
  recordAuditEvent,
  getLatestSuggestions,
  recordExtractionValue,
  recordExtractionSuggestion,
  getLatestExtractions,
  getLatestExtractionSuggestions,
  saveDraft,
  getDraft,
  getLatestDraft,
  listRuns,
  listDrafts,
  recordStance,
  recordStanceSuggestion,
  getCurrentStances,
  getLatestStanceSuggestions,
  runSourceCounts,
  LATEST_SCHEMA_VERSION,
  type RunRow,
  type ModelArtifactRow,
  type PayloadRow,
  type StoredSource,
  type ScreeningRow,
  type ScreeningSuggestionRow,
  type ExtractionRow,
  type ExtractionSuggestionRow,
  type DraftRow,
  type StanceRow,
  type StanceSuggestionRow,
} from './project/db.js';

export {
  buildSnapshot,
  hashSnapshot,
  replayRun,
  snapshotForRankedSources,
} from './replay.js';

export {
  rerunRun,
  compareRerun,
  formatRerunReport,
  RerunError,
  type RerunResult,
  type RerunSourceDiff,
  type RerunOptions,
} from './pipeline/rerun.js';

export {
  runDoctor,
  formatDoctorReport,
  type DoctorReport,
  type DoctorCheck,
  type DoctorStatus,
  type DoctorOptions,
  type DoctorFetch,
} from './doctor.js';

export {
  formatTable,
  formatJson,
  formatSearchJson,
  formatCsv,
  type CsvColumn,
  formatBibtex,
  formatCsl,
  formatSourceList,
  formatSourcesExport,
  type StoredSourcesExportOptions,
} from './export/format.js';
export { markdownToDocx, type DocxOptions } from './export/docx.js';
export { zip, crc32, type ZipEntry } from './export/zip.js';

export { normaliseText, normaliseTitle, normaliseDoi } from './text/normalise.js';
export { sourceIdFor, firstAuthorSurname, stableHash, shortHash } from './text/ids.js';
export { mapLimit } from './util/async.js';
export {
  normaliseStyle,
  registerCslStyle,
  sourceToCsl,
  formatCitation,
  formatBibliography,
  CitationError,
  type CitationStyle,
  type CslSource,
} from './citation/csl.js';
