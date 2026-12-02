# Changelog

All notable changes to Winnow are documented here. The format follows Keep a
Changelog, and the project uses semantic versioning.

## [1.4.0] - 2026-12-03

### Added

- Export from the desktop and web UI. The Sources tab has BibTeX, CSL-JSON and
  CSV buttons, the Evidence tab exports CSV, and Drafts download as Markdown or
  a Word (`.docx`) file. `GET /api/export` serves the same files with the
  formatters behind `winnow export`; bibliographies keep only sources that
  pass the citability rule.
- Word export for drafts: `winnow export --kind draft --format docx --out
  drafts/review.docx`. Winnow writes the document itself, with headings, bullet
  and numbered lists, blockquotes and inline bold, italic and code, so no
  converter has to be installed.
- The desktop and web Search settings take an OpenAlex API key, a Semantic
  Scholar API key and a polite-pool email, beside the Brave, Serper and SearXNG
  settings. They are sent with each search or citation search and override the
  environment for that request. Keys stay in the tab's session storage and are
  never written to the database, logs or exports.

## [1.3.0] - 2026-12-02

### Added

- `winnow chase`: backward and forward citation searching. Seeds are DOIs
  (`--of`, repeatable) or a run's included sources (`--from-included`).
  References and citing papers come from OpenAlex, with Semantic Scholar as a
  fallback. The run carries the included sources over, ranks papers found from
  several seeds first, and records how each new source was found.
- The desktop and web Drafts tab shows progress while a model draft runs:
  elapsed time, whether the model is loading, thinking or writing, and a token
  count. A Cancel button stops the model request.
- `POST /api/review` streams NDJSON progress events when the client accepts
  `application/x-ndjson`; other clients get the same JSON reply as before.
- Citation searching in the desktop and web UI. The Sources tab has a panel
  that chases backward, forward or both from the run's included sources, with
  progress per seed and a Cancel button, and opens the new run. Source cards
  in a chase run show how each source was found. `POST /api/chase` streams
  the same progress as NDJSON.
- `winnow attest`: a reviewer vouches for a source the indexes cannot check
  (a web page, report or paper without a DOI), with a required note saying
  what they checked and optional pasted text that evidence quotes are checked
  against. The source becomes `citable_attested` and drafts mark it
  `[attested]`. Attestations and withdrawals are append-only and audited. The
  Sources tab has the same control, and `POST /api/attest` serves it.

### Fixed

- Argument drafts place each sentence by the stance labels of the sources it
  cites (check 7). An opposing source's evidence is moved to
  Counter-evidence, a sentence citing both sides to Synthesis, and a
  one-source synthesis to its side. Sections render in the argument's order,
  and the draft header counts the moved sentences. The model prompt now gives
  each source's section. A framing sentence under an evidence section is
  dropped.
- A model sentence labelled coverage or framing that cites sources is checked
  as evidence. Small models used these labels for claims, which then passed
  without a quote check and rendered without a citation.
- A sentence that repeats an earlier one word for word is dropped (check 8).
- `winnow replay` and `winnow rerun` now say that chase runs are not supported
  yet, instead of replaying a chase run as if it were a keyword search.

## [1.2.1] - 2026-12-02

### Fixed

- Model drafts from a local Ollama model no longer lose most of the evidence.
  Ollama's OpenAI-compatible endpoint truncated long prompts to the model's
  default context (about 2,000 tokens for qwen3), so the model saw only the
  last few sources. Winnow now calls Ollama's native API with a context window
  sized to the prompt.
- Model drafting no longer times out after 120 seconds. Responses stream, and a
  request fails only after 90 seconds without output (30-minute overall cap).
- Models that reject JSON mode (for example gemma4 on Ollama) or the thinking
  setting are retried once without it.
- Small local models no longer echo the evidence back instead of writing. The
  prompt now gives rules and the output shape first and the evidence as one
  compact record per line, and Ollama enforces the draft's JSON schema.
- A model draft that cites claim IDs instead of source IDs is mapped back to
  the sources, and a cited sentence with no `{{cite:...}}` token gets one, so
  sentences are no longer dropped or rendered without a citation for that.
- A quote given as plain text is attributed to the claim it copies, and a
  sentence with an unknown type is checked as evidence; neither discards the
  whole draft any more.
- Draft headings appear once each; sentences are grouped by section.
- `winnow review --brief` with `mode: argue` now writes an argument, as the
  spec describes.
- `winnow search --brief` with `counter: true` no longer says counter-evidence
  is not implemented; it points to `--counter` and `winnow counter`.

### Added

- `--model-timeout <seconds>` and `WINNOW_MODEL_TIMEOUT` for `review` and
  `argue`.
- `--think` to let reasoning models think before writing. Thinking is off by
  default.
- A progress line while the model writes.
- `winnow doctor --model` reports whether a local model is a thinking model.

## [1.2.0] - 2026-11-21

### Added

- Optional grey-literature web search through Brave, Serper or SearXNG, with
  automatic fallback, a 10-minute cache, and per-provider pacing/backoff.
- CLI `--web` (or `--provider web`) plus `--brave-key`, `--serper-key`,
  `--searxng-url` and `--fallback-order`; environment equivalents are
  supported.
- A Search tab in the desktop/web UI with topic filters, a grey-literature
  toggle, session-only provider keys, and usage/cost guidance.
- `winnow doctor` reports `provider:web` and the search hosts Winnow may
  contact.
- `POST /api/search` saves a run from the desktop/web UI.

### Note

Web results are grey literature: no DOI, `not_indexed_expected`, and
`not_citable` until attested. They are for discovery and screening, not direct
citation.

## [1.1.0] - 2026-11-17

### Added

- Sidebar shell for the local web UI with project, run and section navigation
- About tab with method, privacy, limits and documentation links
- Evidence editing in the web UI, backed by a validated `POST /api/evidence`
  endpoint
- Copy Markdown and Download `.md` actions for drafts
- Component tests for the sidebar, About tab and evidence editing
- Accessible labels for evidence form fields

### Changed

- Improved keyboard accessibility: skip link, focus-visible styles, alert and
  status roles, focusable draft previews, and semantic landmarks
- Responsive sidebar that collapses to a horizontal nav on small screens

## [1.0.0] - 2026-11-17

### Added

- CLI commands: `export`, `rerun`, `doctor`, `project export`,
  `project delete --purge`, and `cache purge`
- `winnow search --counter` and a default search limit of 40
- Audit events for screening, extraction, stance, drafts, searches, counter
  runs, exports, cache purges and remote-model consent
- Model artifact verification for Ollama digests and quantization, with a
  fallback to OpenAI-compatible model lists
- Remote-model consent through the CLI `--allow-remote-model` flag, the web UI
  consent checkbox, and the server consent field
- Desktop installers for macOS, Windows and Linux, with icons, entitlements, a
  notarization hook and a first-run Ollama check
- Planted-error acceptance checks for drafting checks 1-5
- Fuzzy dedupe by title, author and year, plus variant linking for preprint and
  published versions
- Retry with backoff, response size caps and payload caps
- Per-provider pacing, polite-pool email, OpenAlex and Semantic Scholar API
  keys, and Retry-After support
- Server Host/Origin validation, token-protected reads, security headers and
  CSL input validation
- Span-exact quote checks, stance-aware synthesis, framing rules and citation
  fallback reporting

### Changed

- Schema version 9, with model artifacts and run model metadata
- Packaged builds bundle the server and web assets and resolve them from
  `process.resourcesPath`
- Version 1.0.0 across all packages

### Security

- The session token is required for all `/api` reads except `/api/session`
- Remote model endpoints require explicit consent
- Model base URLs are restricted to http(s) and cannot contain credentials
- CSL files reject DTDs, entities and oversized payloads
- The Electron renderer remains sandboxed and isolated

### Known limitations

- The Weigh stage is deferred; study design and quality flags are not computed
- SYNERGY and counter-evidence recall benchmarks are deferred; the planted-error
  checks 1-5 are in the test suite
- Local macOS signing is blocked by a macOS 25.6 AppleDouble/codesign issue;
  CI signing and notarization are configured