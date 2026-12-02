# Worked example: "AI is not information systems"

A complete Winnow run on one question, from search to draft, using live
OpenAlex and Crossref data. It was first run on 2 December 2026 and rerun on
3 December 2026 with Winnow 1.4.0. The rerun returned the same 15 sources in
the same order, the recorded decisions, evidence and stance labels applied
unchanged, and the chase found the same 32 papers the same way. Citation
counts and decision timestamps are the only values that moved. It shows what
each stage produces and what the checks do. It is a demonstration, not a
finished review: fifteen sources is a small sample, and a real review would
screen the chased citations (step 6) and read full texts.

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

# 6. Chase citations from the 7 included sources: 25 new sources kept,
#    the 7 included ones carried over with their decisions
winnow chase . --from-included --limit 25 --format csv --out exports/chase.csv

# 7. Export: files for a reference manager, the evidence table, and a Word draft
winnow export . --kind sources --format bibtex --out exports/sources.bib
winnow export . --kind sources --format csl --out exports/sources.csl.json
winnow export . --kind sources --format csv --out exports/sources.csv
winnow export . --kind evidence --format csv --out exports/evidence.csv
winnow export . --kind draft --format docx --draft <draft-id> --out drafts/argument-model-gemma4.docx
```

The two model drafts are the ones written on 2 December. A model words a draft
differently each time, so they were kept rather than regenerated; everything
else in this folder comes from the 3 December rerun. The desktop app has the
same exports as buttons: Sources (BibTeX, CSL-JSON, CSV), Evidence (CSV) and
Drafts (Markdown or Word).

## Files

| File | What it is |
|---|---|
| [brief.md](brief.md) | Question, thesis, filters and criteria |
| [exports/sources.csv](exports/sources.csv) | The 15 selected sources with verification axes |
| [exports/sources.bib](exports/sources.bib) | The same sources as BibTeX |
| [exports/sources.csl.json](exports/sources.csl.json) | The same sources as CSL-JSON, for Zotero and other reference managers |
| [exports/screen-decisions.csv](exports/screen-decisions.csv) | Include/exclude decisions with reasons |
| [exports/screening.csv](exports/screening.csv) | Decisions next to the tool's suggestions |
| [exports/evidence-confirmed.json](exports/evidence-confirmed.json) | Confirmed evidence values, each with its quote |
| [exports/evidence.csv](exports/evidence.csv) | The 38 confirmed values with their quotes, and the tool's suggestions beside them |
| [exports/stance.csv](exports/stance.csv) | Stance labels relative to the thesis |
| [exports/chase.csv](exports/chase.csv) | Chase run: the 7 included sources, then 25 new ones with how each was found |
| [drafts/argument-model-gemma4.md](drafts/argument-model-gemma4.md) | Argument written by a local model (gemma4), after checks |
| [drafts/argument-model-gemma4.docx](drafts/argument-model-gemma4.docx) | The gemma4 argument as a Word document |
| [drafts/argument-model-qwen3.md](drafts/argument-model-qwen3.md) | Argument written by a smaller local model (qwen3:4b), after checks |
| [drafts/argument-template.md](drafts/argument-template.md) | Argument from the deterministic template writer |
| [drafts/review-template.md](drafts/review-template.md) | Structured review from the template writer |

## What to look at

- **The gemma4 draft keeps 9 sentences, drops 2 and covers all seven
  sources.** One dropped sentence restated the thesis as a finding without a
  quote; the other was labelled synthesis but cited a single source. One
  sentence was moved to the section that matches its source's stance label
  (check 7), and Kühl et al. (2022), the one opposing source, sits under
  Counter-evidence.
- **The qwen3:4b draft keeps 11 sentences and drops 1**, which cited the years
  2005 and 2020, not in the quote it used. Four sentences were moved to match
  their stance labels. It leaves out Rhue (2024). The checks are
  deterministic: they compare citations, quotes, numbers and sections against
  the confirmed evidence and stance labels.
- **Small models mislabel claims.** An earlier qwen3:4b run labelled claims as
  "coverage" and repeated sentences word for word, so uncited claims reached
  the draft. Cited coverage and framing sentences are now checked as evidence,
  and repeats are dropped (check 8).
- **Placement is checked by section, not by wording.** Before check 7, gemma4
  put Kühl et al. (2022) under Supporting evidence and qwen3:4b put Ågerfalk et
  al. (2022), a supporting source, under Counter-evidence. The check now moves
  such sentences, but it cannot tell whether a sentence's wording represents
  its source fairly. That is what the support pass (`--support`) and the
  reviewer are for.
- **Chasing finds the shared literature.** Sources found from several seeds
  rank first: *Generative artificial intelligence* (2023) cites three of the
  included sources, and *Next generation digital platforms* (2019) is cited by
  three. OpenAlex and Semantic Scholar have no reference list for Ågerfalk et
  al. (2022), so only its citing papers were found.
- **The template drafts** list confirmed evidence section by section. They are
  faithful but read as structured notes, not prose. Two sources share a method
  value: Collins et al. (2021) and Ågerfalk et al. (2022) both use *Systematic
  literature review*. The argument keeps the first sentence and drops the
  second as a repeat (check 8), and the dropped sentence is listed in the
  draft's appendix.
- **The screening suggestions are weak.** The heuristic suggested including
  *Artificial Intelligence in Meta-optics*; the human decision excluded it.
- **One reference has a garbled author.** Crossref lists an affiliation,
  "TU Dortmund/Fraunhofer ISST", as an author of Schoormann et al. (2023),
  and it renders as "ISST, T. D.".

On the machine used, the gemma4 and qwen3:4b drafts each took under three
minutes through a local Ollama, with thinking off (the default). The
chase took about a minute, most of it pacing requests at one per second.
