# Worked example: "AI is not information systems"

A complete Winnow run on one question, from search to draft, using live
OpenAlex and Crossref data on 2 December 2026. It shows what each stage
produces and what the checks do. It is a demonstration, not a finished review:
fifteen sources is a small sample, and a real review would chase citations and
read full texts.

**Question:** Is artificial intelligence part of the information systems
discipline, or a distinct field that IS studies?

**Thesis:** AI is not information systems; IS research studies the use,
management and consequences of AI rather than building AI itself.

## Who made the human decisions

Screening, extraction and stance labels are human decisions in Winnow. For
this example they were made by Claude (an AI assistant) acting as the
reviewer, and are recorded under the reviewer name "Claude (demo reviewer)".
Each one can be read and changed in the files below.

## Steps

```bash
winnow init ai-not-is && cd ai-not-is
cp ../brief.md briefs/question.md

# 1. Search: 30 retrieved, 15 selected, 15 DOIs verified citable
winnow search "artificial intelligence information systems discipline research" \
  --brief briefs/question.md --limit 15

# 2. Screen: tool suggestions, then human decisions (7 included, 8 excluded)
winnow screen . --brief briefs/question.md --suggest
winnow screen . --decisions exports/screen-decisions.csv --reviewer "Claude (demo reviewer)"

# 3. Extract: 38 values, each tied to a verbatim quote from the abstract
winnow extract . --suggest
winnow extract . --decisions exports/evidence-confirmed.json --reviewer "Claude (demo reviewer)"

# 4. Stance against the thesis: 5 supports, 1 opposes, 1 mixed
winnow stance . --thesis "AI is not information systems; ..." \
  --decisions exports/stance.csv --reviewer "Claude (demo reviewer)"

# 5. Draft. The brief's mode is argue, so review writes an argument.
winnow review . --brief briefs/question.md --out drafts/argument-template.md
winnow review . --brief briefs/question.md --writer model --model qwen3:4b \
  --out drafts/argument-model-qwen3.md
winnow review . --brief briefs/question.md --writer model --model gemma4 \
  --out drafts/argument-model-gemma4.md
winnow review . --out drafts/review-template.md   # without the brief
```

## Files

| File | What it is |
|---|---|
| [brief.md](brief.md) | Question, thesis, filters and criteria |
| [exports/sources.csv](exports/sources.csv) | The 15 selected sources with verification axes |
| [exports/sources.bib](exports/sources.bib) | The same sources as BibTeX |
| [exports/screen-decisions.csv](exports/screen-decisions.csv) | Include/exclude decisions with reasons |
| [exports/screening.csv](exports/screening.csv) | Decisions next to the tool's suggestions |
| [exports/evidence-confirmed.json](exports/evidence-confirmed.json) | Confirmed evidence values, each with its quote |
| [exports/stance.csv](exports/stance.csv) | Stance labels relative to the thesis |
| [drafts/argument-model-gemma4.md](drafts/argument-model-gemma4.md) | Argument written by a local model (gemma4), after checks |
| [drafts/argument-model-qwen3.md](drafts/argument-model-qwen3.md) | Argument written by a smaller local model (qwen3:4b), after checks |
| [drafts/argument-template.md](drafts/argument-template.md) | Argument from the deterministic template writer |
| [drafts/review-template.md](drafts/review-template.md) | Structured review from the template writer |

## What to look at

- **The gemma4 draft keeps 13 sentences, drops 1 and covers all seven
  sources.** The dropped sentence restated the thesis as a finding with no
  citation or quote.
- **The qwen3:4b draft keeps 8 sentences and drops 3**, each with its reason in
  the appendix. One cited the years 2005 and 2020, which are not in the
  quote it used; one was labelled synthesis but cited a single source; one
  restated the thesis as if it were a finding. The checks are deterministic:
  they compare citations, quotes and numbers against the confirmed evidence.
- **The checks do not judge placement.** qwen3:4b put Ågerfalk et al. (2022),
  labelled as supporting, under Counter-evidence and left out Rhue (2024);
  gemma4 put Kühl et al. (2022), the one opposing source, under Supporting
  evidence. Both put single-source sentences under Synthesis. Read a draft
  against the argument map and the evidence table.
- **The template drafts** list confirmed evidence section by section. They are
  faithful but read as structured notes, not prose.
- **The screening suggestions are weak.** The heuristic suggested including
  *Artificial Intelligence in Meta-optics*; the human decision excluded it.
- **One reference has a garbled author.** Crossref lists an affiliation,
  "TU Dortmund/Fraunhofer ISST", as an author of Schoormann et al. (2023),
  and it renders as "ISST, T. D.".

On the machine used, the gemma4 draft took 100 seconds and the qwen3:4b draft
192 seconds through a local Ollama, with thinking off (the default).
