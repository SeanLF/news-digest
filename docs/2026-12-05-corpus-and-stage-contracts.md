# Corpus and stage contracts

*2026-12-05. A proposal, not a decision: what is decided goes to `docs/decisions.md`. Written after run 378
shipped "the source text is cut off before further detail" in the Le Monde budget story.*

## Requirements

In Sean's words where he gave them; every plan step below names the rows it serves.

| R | Requirement | Source |
|---|---|---|
| R1 | Readers never see text about our own machinery ("source text is cut off") or a fact completed from a fragment. | "why did today's digest say ..." |
| R2 | Fix the shape, not the symptom: "the big picture and right problem shape". | Sean |
| R3 | Cost stays near today's (~$2/day, $1.26 on run 378). | Sean |
| R4 | Stages stay on the Claude Agent SDK so a change is tested locally on the plan: "messages api -> no". | Sean, `decisions.md` 2026-12-05 |
| R5 | Store the schema.org `NewsArticle` data of the pages we fetch. | Sean |
| R6 | Think in domains, contracts, schemas, data, UI and the seams between them; per seam: inputs, outputs, schemas, rules, properties. | Sean |
| R7 | Adopt what an ecosystem already has; hand-roll nothing a standard or library covers. | Sean, standing rule |
| R8 | Facts only from the RSS summary or the fetched text; the model never sees a URL; dedup is never skipped. | `CLAUDE.md` "Don't" |
| R9 | Every step ships alone, tests first, and a change upstream of SELECT is replayed before it deploys. | `CLAUDE.md`, lesson *a-change-upstream-of-select-is-an-editorial-change* |
| R10 | Wire copy is not counted as independent outlets on the bias bar. | memory: bias bar overstates independence |
| R11 | The site helps the distribution goal (builder recognition, prod reach about zero). | memory: distribution |
| R12 | Publishing and fetching stay lawful and polite: AI disclosure, robots rules, unsubscribe. | found in this pass |

## The map

| Domain | Owns | Data today |
|---|---|---|
| Intake | sources, feed fetches, raw articles | `sources.json`; `articles`, `source_fetches` |
| Corpus | a run's articles under `A{n}`: title, summary, full text, page metadata | four shapes: `article_index.json`, `articles_N.csv`, `article_fulltext.json`, the table |
| Editorial | clusters, selection, stories, checking, repair, attribution | stage artifacts, Zod-checked outputs |
| Continuity | threads, recaps | thread tables, recap artifacts |
| Publication | the issue, render, send | `issues`, `sends`, `story_sources` |
| Site | archive pages, feeds, `/sources` | the database as `digest_ro` |
| Ops | runs, attempts, model calls | `runs`, `run_attempts`, `model_calls` |

Strong seams: Editorial to Publication (`contracts/selections.ts`), every model output (Zod), Publication to
Site (read-only role). Weak seam: Corpus to Editorial. It has no schema; every stage takes the files
matching `articles_*`, parses the CSV again (six places, `relax_column_count`), and joins by id string.
Both of run 378's defects came through it.

## Contract inventory (as of 47df6dc0)

| Seam | Input | Output schema | Rules in code | Rules in the prompt only |
|---|---|---|---|---|
| fetch | feed XML | `Fetched` type, unchecked | link required, safe URL, 20,000-char raw guard | - |
| prepare | `Fetched[]` | none: CSVs + index | dedup at 0.8, link scrub, 1,500-char summary cut | - |
| cluster-extract | rows | `ExtractItemsSchema` (`cluster/tags.ts`) | batch scope, fallback at most 25% | English tags |
| select | all articles, clusters, recaps | `SelectedSchema` (`activities/select.ts`) | ids known, non-empty | must-know at most 6, should-know at most 14 |
| fulltext | selected ids | none (`id -> text`) | sentence cut + `[truncated]`, SSRF guard | - |
| write | the story's own articles + full text | `BranchDraftSchema` (`activities/write.ts`) | no ids outside its evidence, fields non-empty, issue budget | no fabrication, no added precision, no asserted causation, the cut-off rule |
| coherence | cited articles | `CoherenceReportSchema` (`contracts/`) | every story covered | three probes, cited only |
| repair | cited articles + requests | `RepairedSchema` (`activities/repair.ts`) | flagged fields only, recheck must pass | correct or delete, never add |
| attribute | drafts, report, full text | `replySchema` (`activities/attribute.ts`) | - | quote grounding |
| assemble | all of the above | `SelectionsSchema` (`contracts/`) | preheader length | - |
| pre-send / run-health | the issue / the run | - | `INTERNAL_ID_LEAK`, `EMPTY_FIELD`, `STORY_COUNT`, `ZERO_STORIES`, ... | - |

What it shows: outputs have contracts and inputs have none; schemas live in three places; some
prompt-only rules are checkable in code (SELECT's caps, talk about the sources, a number no cited article
contains); the cross-seam properties (every cited id resolves; WRITE and COHERENCE see the same text; no
URL and no unmarked cut in any model input) hold by accident, not by test; presentation is stored as
data (HTML escaping, `[truncated]`, CSV).

## Adopt

| Need | Adopt | Use | R |
|---|---|---|---|
| The article record | IPTC ninjs 3.2 ("News in JSON"), a profile: `headlines`, `descriptions`, `bodies`, `by`, `infoSources`, `genres`, `subjects`, `language`, `firstCreated`, `altIds`, `digitalSourceType` | Field names for `contracts/article.ts`; a test validates a corpus against IPTC's JSON Schema 2020-12 with ajv. The models never read ninjs; they read a render. | R6 R7 |
| Page metadata | schema.org `NewsArticle` read with extruct (pinned, canary) in the Python worker | `by`, `genres` (`OpinionNewsArticle`), `infoSources` (an AP byline), `isAccessibleForFree`; 17 of 24 sources sampled publish it | R5 R10 |
| Text boundaries | `Intl.Segmenter` (Unicode UAX #29, built into Node) | Word and grapheme boundaries for every cut, including scripts without spaces; replaces the regexes in `fitSummary` | R1 R7 |
| Text identity | Unicode NFC (UAX #15) once at prepare | One normal form before dedup and matching (today NFKC/NFKD in three places) | R8 |
| URL identity | WHATWG URL (`new URL`) plus a tracking-parameter list | Replaces the regex `canonicalUrl` for dedup | R7 R8 |
| Language | BCP 47 tags, from the feed's `<language>` and the page | ninjs `language`; tells WRITE what it translates | R6 |
| Claim to evidence | W3C Web Annotation `TextQuoteSelector` shape (`exact`, `prefix`, `suffix`) | COHERENCE claims and attribution quotes point at text a substring check can confirm | R1 R8 |
| Properties | fast-check 4 + `@fast-check/vitest` | The cross-seam properties above; arbitraries by hand (Zod bridges are stale) | R6 R9 |
| Topics (later) | IPTC Media Topics | A controlled vocabulary for cluster keywords and interest priorities; an editorial change | R6 |

Skip: oRPC (the seams are Temporal activities, already typed calls), schema-dts (types only, and the
parse is in Python), data-contract standards such as ODCS (for many teams, not one box), Anthropic
Citations (Messages API only, against R4).

## Gaps the requirements pass found

1. **Robots rules (R12).** Full-text fetching does not read `robots.txt` (RFC 9309). The IETF AIPREF drafts
   (`draft-ietf-aipref-vocab`, `-attach`, which adds a `Content-Usage` rule to RFC 9309) are not RFCs yet:
   watch them, honour `robots.txt` now.
2. **Polite fetching (R12, R3).** Feeds are fetched without conditional requests (`ETag` / `If-Modified-Since`,
   RFC 9110); the Guardian already refuses a bare client.
3. **AI disclosure (R12).** EU AI Act Article 50(4) applies from 2 August 2026 to AI-generated text published
   on matters of public interest unless a person holds editorial responsibility. The site already says
   "Written by Claude" / "AI-written"; check the email says it too, and mark it machine-readably (ninjs
   `digitalSourceType`, schema.org on our pages).
4. **Unsubscribe (R12).** `broadcast.ts` sets no `List-Unsubscribe` / `List-Unsubscribe-Post` (RFC 2369,
   RFC 8058); confirm Resend's broadcasts add both, from the raw headers of a received issue.
5. **Our own pages (R11).** Issue pages carry Open Graph only; the same mapping that reads schema.org can
   write it (`NewsArticle` / `CollectionPage` JSON-LD) at no model cost.
6. **Old runs.** Resume, the judge fixtures and the gate read the four legacy artifacts; the corpus loader
   must read them for as long as one can be resumed.

## Plan

Two rules: expand, migrate, contract; and a commit is either a refactor (the models' input byte-identical
to a snapshot of run 378) or a behaviour change (replayed per R9), never both. All of it is inside
activities, so the workflow's command sequence does not change.

| Step | Kind | What | R |
|---|---|---|---|
| 0 | behaviour | Replay SELECT on run 378 for 841d35e8..b5d57952, then deploy or not | R9 |
| 1 | test | Snapshot what SELECT, WRITE, COHERENCE and REPAIR receive on run 378 (trimmed fixtures) | R9 |
| 2 | refactor | `contracts/article.ts` (ninjs profile) and `loadCorpus(store, runId)` built from the four legacy artifacts; ninjs schema test | R6 R7 |
| 3 | refactor | Per stage, `view(corpus) -> Input` and `render(Input) -> files`; one stage per commit, its snapshot unchanged; then the six CSV parsers go | R2 R6 |
| 4 | test | fast-check properties: cited ids resolve to an article and a URL; same text for WRITE and COHERENCE; no URL, no unmarked cut | R1 R8 |
| 5 | behaviour | SELECT caps as a code rule (count past overruns first); a run-health alarm for talk about the sources | R1 R6 |
| 6 | behaviour | Presentation out of data: unescaped text, `truncated` as a field, the marker in render; cuts through `Intl.Segmenter`; NFC at prepare | R1 R7 |
| 7 | behaviour | prepare writes `corpus.json`; the Python worker adds `by`, `genres`, `infoSources`, `isAccessibleForFree` from schema.org; robots.txt honoured | R5 R10 R12 |
| 8 | behaviour | Site writes schema.org JSON-LD; conditional feed requests; unsubscribe and disclosure checks | R11 R12 |
| 9 | contract | Stop writing the legacy artifacts once no reader and no resumable run needs them | R2 |

Not in scope: the Messages API (R4); Media Topics until steps 1-7 land; changing what SELECT reads beyond
what step 0 already measures.

## Sources

- IPTC ninjs: https://iptc.org/standards/ninjs/ ; schema 3.2: https://iptc.org/std/ninjs/ninjs-schema_3.2.json
- IPTC Media Topics: https://iptc.org/standards/media-topics/
- W3C Web Annotation selectors: https://www.w3.org/TR/wpub-ann/
- EU AI Act Article 50: https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50 ; FAQ:
  https://digital-strategy.ec.europa.eu/en/faqs/transparency-obligations-under-article-50-ai-act
- IETF AIPREF: https://datatracker.ietf.org/doc/draft-ietf-aipref-attach/ ; https://www.ietf.org/archive/id/draft-ietf-aipref-vocab-08.html
