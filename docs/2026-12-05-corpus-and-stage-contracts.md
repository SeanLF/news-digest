# Corpus and stage contracts

*2026-12-05. A proposal, not a decision: what is decided goes to `docs/decisions.md`. Written after run 378
shipped "the source text is cut off before further detail" in the Le Monde budget story.*

## Requirements

In Sean's words where he gave them ("Sean"); the rest from `CLAUDE.md`, the code, or this review.

### Functional: what the system does

| F | Requirement | Source |
|---|---|---|
| F1 | Fetch the active feeds daily and keep what is new since the last run. | code |
| F2 | Drop duplicates against recent digests and titles; never skip it. | `CLAUDE.md` |
| F3 | Group articles into stories and pick must-know (at most 6) and should-know (at most 14). | `select.md` |
| F4 | Write each story only from its own articles' summary or fetched text: nothing fabricated, no fragment completed, no text about our machinery ("source text is cut off"). | Sean ("why did today's digest say ..."), `CLAUDE.md` |
| F5 | Check every story against its cited articles; repair or drop it; fail closed. | `decisions.md` 2026-07-22 |
| F6 | Attribute each story to its outlets with their bias, and do not count wire copy as independent outlets. | memory: bias bar |
| F7 | Continue story threads across issues. | code |
| F8 | Render web and email; hold 15 minutes for approve or reject when a pre-send check fails; send; archive. | code |
| F9 | Store the schema.org `NewsArticle` data of the pages we fetch. | Sean |
| F10 | Say machine-readably, on our own pages, what each thing is (the publication, an issue, a story, its sources, a thread, its open questions), where it came from, and that it is AI-written. | review (gaps 3, 5), Sean ("schema.org for what we already have") |
| F11 | Let a reader's own agent (Claude, ChatGPT) lay out an issue for them over MCP, from the stories the run already checked; the subscription stays one broadcast. | Sean |

### Non-functional: how well, within what

| N | Requirement | Measure today | Source |
|---|---|---|---|
| N1 | Cost | about $2/day (run 378: $1.26) | Sean |
| N2 | Deadline | run within 230 min (`RUN_DEADLINE_MS`); deploy refused within 25 min of a run | code |
| N3 | Local testability | every stage runs on the dev stack on the Claude plan, so stages stay on the Agent SDK | Sean ("messages api -> no") |
| N4 | Replay safety | workflow code deterministic; changes live in activities | `CLAUDE.md` |
| N5 | Change safety | tests first; the hook's unit tests in about 8 s; a change upstream of SELECT replayed before deploy; a refactor proven byte-identical | `CLAUDE.md`, lessons |
| N6 | Maintainability | one schema per seam in one home; adopt before hand-rolling; no comments in code | Sean, `CLAUDE.md` |
| N7 | Security | the model never sees a URL; fetches pass the SSRF guard; the site reads as `digest_ro` | `CLAUDE.md`, code |
| N8 | Footprint | box CX23, 4 GB, containers capped at 2 GB; the Mac's load kept low | memory |
| N9 | Compliance and politeness | robots.txt (RFC 9309); conditional requests (RFC 9110); one-click unsubscribe (RFC 2369, 8058); AI Act Art. 50 disclosure | review |
| N10 | Email size | under Gmail's 102 KB clip: 66-77 KB since f40cbdad (2026-11-10: MJML 6 alpha, Outlook markup off, minified); no check holds a run that goes back over | code |
| N11 | Accessibility | WCAG 2.2 on the site (audit open) | memory |
| N12 | Observability | every model call in `model_calls`; run-health alerts; healthchecks.io | code |
| N13 | Reach | the site helps builder recognition (prod reach about zero) | memory |
| N14 | Untrusted input | publisher text reaches the models: tools limited to Read and Grep, every output schema-checked, no URL in, no instruction from an article obeyed | code, review |

Relaxed (Sean, 2026-12-05): the email need not be MJML; the site need not stay server-rendered string
templates; TanStack and shadcn are acceptable.

## Systems

Context: who and what the system talks to. The arrows are the seams; each names its contract.

```mermaid
flowchart LR
  pubs["Publishers<br/>(feeds, article pages)"] -- "RSS/Atom/JSON Feed; HTML + schema.org JSON-LD" --> box
  box["news-digest<br/>(one Hetzner box)"] -- "Agent SDK: prompt + rendered input -> Zod-checked JSON" --> anthropic["Anthropic API"]
  box -- "Resend broadcast: email.html" --> resend["Resend"] --> readers["Readers<br/>(Gmail, iCloud)"]
  readers -- "HTTPS: issue pages, feeds, /sources" --> box
  box -- "Google News links -> publisher URLs" --> gnews["Google News"]
  box -- "pings" --> hc["healthchecks.io"]
  box -- "model-call traces, privacy mode" --> ph["PostHog"]
  sean["Sean (operator)"] -- "approve/reject a hold; bin/ops over SSH; make deploy" --> box
```

Containers on the box, and the seam each pair shares:

```mermaid
flowchart LR
  proxy["kamal-proxy"] --> site["site (Hono)"]
  site -- "SQL as digest_ro" --> pg[("Postgres: digest + Temporal")]
  temporal["Temporal server"] -- "task queues" --> worker["TS worker<br/>workflow + activities"]
  temporal -- "python queue: ids+URLs -> text" --> py["Python worker<br/>(trafilatura)"]
  worker -- "artifacts, tables (dbmate migrations)" --> pg
  temporal --> pg
```

The dev stack is the same containers under docker compose, with resend-fake in place of Resend and the
Claude plan's login in place of the API key (N3).

## Domains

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

## Layers

Inside the worker, the layers a change should respect:

| Layer | Holds | Lives today | Must not hold |
|---|---|---|---|
| Domain | concepts and pure rules: Article, Corpus, Story, Selection, ids, dedup, wire detection, cluster join, `checkSelected`, `checkBranch`, `buildRepairRequests`, leaks | `contracts/`, `cluster/`, part of `prepare/`; many rules inside `activities/` | I/O, clock, formats, model calls |
| Policy | editorial and operational choices held as data: tier caps, interest priorities, source ratings (`sources.json`), feature flags and thresholds (env) | prompts (caps, priorities), `sources.json`, env read ad hoc (`ops/env.ts` checks by hand, no schema) | logic |
| Data | persistence and formats: artifacts, tables, migrations, (de)serialisation | `store/`, `db/`; parsing scattered through `activities/` | rules |
| Application | one stage's use case: inputs to a checked output | `activities/`, `runner/` | parsing, presentation |
| Process | the order of stages, holds, retries, deadlines; deterministic, replayed | `workflow/` | I/O, clock |
| Integration | one adapter per outside system, translating its shapes to ours: feeds and pages (`fetch/`, Python worker), Anthropic (`runner/`), Resend (`resend/`), Google News (`gnews`), PostHog, healthchecks | mostly separate already | domain rules |
| UI | for readers (web, email, site) and for models (the prompt and its rendered input) | `render/`, `templates/`, `design/`, `site/pages`, `agents/*.md`; model input rendered inside activities and prepare | rules, storage |
| Wiring | construction and configuration | `activities/real.ts`, `worker.ts`, `deployment.ts`, `site/main.ts`; Docker, Kamal, tofu (seanfloyd-infra) | logic |

Beside them, two planes that watch rather than do: **quality** (pre-send checks, run-health invariants,
the judges, `make band` and `planted`) and **operations** (`model_calls`, logs, alerts, `bin/ops`). And one
boundary that crosses every layer: **trust** (N14). Publisher text is untrusted from fetch to render; it is
stripped and link-scrubbed at prepare, reaches models that hold only Read and Grep, and comes back only
through a schema.

The mixing is in `activities/`. `write.ts` (275 lines) does 22 store or file calls, 8 CSV parses or
stringifies, a model call and two rule checks; `threads.ts` (618 lines) has 11 CSV calls; `prepare`
escapes HTML and splits files at 10,000 tokens for the Read tool, which is presentation for a model done
in the data layer. Two well-known shapes fit and need no library: Functional Core, Imperative Shell, and
Ports and Adapters. Temporal already enforces half of it: the workflow is pure orchestration, and
activities are the shell. The target per stage is a thin activity: load (data) -> view (domain) -> render
(UI) -> run the model (logic) -> check (domain) -> store (data). Dependencies point inward (wiring ->
logic -> domain; data and UI as adapters), enforced by import rules in the linter (`oxlint`'s
`no-restricted-imports` per directory, or dependency-cruiser), so `contracts/` cannot import `store/`,
`runner/` or `node:fs`.

## Lifecycles

The things with a lifecycle, and what enforces each:

| Thing | States and transitions | Enforced by | Gap |
|---|---|---|---|
| Run | running -> completed (sent, disabled, rejected, held-out, skipped) or failed; failed -> running (a resume); completed -> running only while readers have nothing of it | Postgres trigger `runs_transition` | no TypeScript type mirrors it: a transition table in the domain, and a test that it and the trigger agree on every pair |
| Run attempt | running -> completed or failed | a CHECK | - |
| The run's process | the stages in order; a failed pre-send check holds for approve, reject or a 15-minute timeout; a failed stage parks for retry or abort | Temporal (`digest.workflow.ts`, `signals.ts`), replay-checked | - |
| Artifact | current -> quarantined or replaced; one current per run and name | a partial unique index | each stage decides reuse by hand (step 8b) |
| Story, inside a run | planned (SELECT) -> drafted (WRITE, `draft_sNN`) -> checked: pass, or fail with fields -> repaired -> rechecked -> kept or dropped -> assembled -> published | nothing: implicit in artifacts | after WRITE a story has no id; COHERENCE and REPAIR results are matched back to stories by article ids plus a normalised headline (`resultMatches`, and ATTRIBUTE's `storyKey`). Carry the plan index through every output and hold a story as a union of its states (step 3b) |
| Issue | revision 1, 2, ... append-only; visible once its row exists | the primary key; rows never updated | - |
| Send | claimed -> draft -> queued -> sending -> sent or failed; a claim given up is deleted | conditional UPDATEs in `activities/broadcast.ts` (claim token, `status = 'claimed'`) | the order lives in code only: a trigger like the runs one, or a test over every transition |
| Thread | active <-> dormant (more than 3 sent runs with no published update); merged (final) | derived in the `thread_state` view, never stored | - |
| Thread question | open -> resolved by its first published resolution | derived in `thread_question_state` | - |

Three kinds of enforcement already: the database holds what readers depend on (runs, issues), views
derive what can be computed (threads, questions), and Temporal runs the process. The story is the one
lifecycle with no home, and it is the one the checking stages depend on. The shape for it is a
discriminated union per state with pure transition functions in the domain; no state-machine library.

## UI

Two UIs, one rule: a UI is a pure render of a contract, and its constraints are tests.

| | Reader UI | Model UI |
|---|---|---|
| Contract in | `SelectionsSchema` + the article index (and threads) | the stage's `Input` view of the corpus |
| Render | `render/web.ts`, `render/email.ts` (MJML 6.0.0-alpha.1), `site/pages/*` | the prompt (`agents/*.md`, frontmatter Zod-checked) + rendered files (CSV/JSON) |
| Spec | `docs/design-system.md`: tokens, type, components, email constraints, chrome, accessibility | the prompt; the input-file shapes are this doc's step 3 |
| Constraints as tests today | render snapshots, pre-send checks, `bin/cssdiff` | output schemas, `assertNoUrls` |
| Constraints missing | email under 102 KB (N10) as a pre-send check (f40cbdad got under it; nothing holds a run that goes back over); WCAG 2.2 (the design system says 2.1) checked with axe-core on rendered fixtures (N11); the AI-written notice in the email (N9) | no unmarked cut; same text for WRITE and COHERENCE (step 4) |

### The reader UI's stack

Today: 6,407 lines of string templates, HTML and CSS (`render/`, `site/`, `templates/`, tests excluded),
served by Hono, with four inline scripts on the issue page (theme without a flash, the toggle, the story
rail, hiding a translation proxy's bar). The email is MJML 6.0.0-alpha.1, npm's `experimental` tag, chosen
in f40cbdad to drop Outlook markup and get under Gmail's clip; a test fails on any MJML bump.

In order of what it pays:

1. **Components typed by the contract.** React (TSX) components whose props are slices of
   `SelectionsSchema` and the thread and source views: the compiler checks every field a component reads.
   React because one component model reaches every reader surface: the web (server render), the email
   (React Email), social images (Satori), and shadcn.
2. **The email on React Email** (Resend's own library, `resend/react-email`; step 10). It replaces an alpha in the send path with a stable library,
   and the email shares components and tokens with the web. Gate: the evidence f40cbdad used, runs
   344-353 and 378 re-rendered under the clip with margin, and screenshots at 400 and 700 px, light and
   forced dark, that match.
3. **The web pages rendered on the server from the same components**, on the existing Hono routes, with
   no client runtime. A reading page gains nothing from hydration, and less script makes N11 easier.
4. **TanStack Start, shadcn and oRPC when the first feature needs client state** (step 11). Candidates: an
   operator page (Sean is unsure he wants one), search as you type, following a thread, the personalised
   issue below. An operator page stays off the public site: the site sits behind kamal-proxy and never
   sees a client IP, so it cannot tell a tailnet request from any other. The tailnet already reaches the
   box through `tailscale serve` (the Temporal UI, 127.0.0.1:8233), which sends a signal such as approve
   to a workflow; check that before writing any operator page. Start brings typed routes and loaders, a per-route `head()` for Open Graph and
   JSON-LD, and server functions; every mode in its selective-SSR guide ends in client rendering or
   hydration, so a Playwright check keeps the issue page readable with JavaScript off. shadcn gives the
   interactive pieces focus and ARIA handling (N11); its CLI copies components into the tree, so they are
   our code to maintain. oRPC's typed client calls the procedures step 12 already defined.
5. **One token source.** With Tailwind v4 (its `@theme` takes CSS variables) on the web and the same values
   in the email, `design/tokens.css` feeds both. Whether React Email's Tailwind support covers v4 is part
   of the step 10 spike.

### A personalised issue, laid out by the reader's own agent

Sean (2026-12-05): the subscription stays one Resend broadcast; a custom issue goes through MCP, laid out
by the reader's own Claude or ChatGPT. The model and its cost are the reader's; we serve data, a catalog
and a renderer.

- **A remote MCP server on the site** (Streamable HTTP, read-only as `digest_ro`, public like the pages):
  tools that return an issue, a thread or a search as stories with ids, and the catalog of our components
  with `catalog.prompt()` as the instructions for laying them out.
- **`@json-render/mcp`** serves the layout tool as an MCP App: the reader's model sends a spec, and the
  issue renders inside their chat with our components. Claude and ChatGPT both open MCP Apps.
- **Props are story ids, never text.** The spec chooses order, grouping, emphasis and what to leave out;
  the server fills every headline, summary and source from the checked issue and rejects an unknown id.
  A reader's model is untrusted input (N14): with text props it could put words under our name. F4 and
  F5 hold because nothing it sends becomes copy.
- **Agents without MCP** already have `llms.txt`, `llms-full.txt` and every page as Markdown; no second
  API for them.
- **It reverses a decision.** The 2026-09-24 web-tier record deleted the public MCP surface ("the owner
  runs one locally"); adopting this is a new entry in `docs/decisions.md`.

Whose pain: step 10 is Sean's (an alpha in the send path); readers' clipping is already fixed. Steps 3
and 4 solve no measured reader pain. They serve maintainability (strings to typed components) and reach
(the site is what a visitor judges). Without a feature that needs client state, step 4 is a toy.

### oRPC and the site's routes

The site has 33 routes. 32 are GETs that return a document (HTML pages, Markdown, the RSS feed,
`llms.txt`, `robots.txt`, images); one returns JSON (`/stats.json`); one action takes a form post
(`POST /subscribe`, which works without JavaScript). oRPC is for procedures that take and return typed
data; a page, a feed or an image is not one, and wrapping them would add a layer that serves no caller.
So:

- **Documents stay Hono routes**, their params checked with Zod (`@hono/zod-validator`).
- **The procedures are oRPC from their first one, the MCP tools of step 12.** One router, written once
  with Zod, serves every caller that comes: MCP tools (`@orpc/mcp`), an HTTP route with a generated
  OpenAPI document, and later a typed client with TanStack Query (step 11), with no second definition
  of any procedure. oRPC is mostly type inference, not a generation step; what compounds is that each new
  caller costs an adapter, not a rewrite.
- **`@orpc/mcp` is a beta** (2.0.0-beta.44, on oRPC 2; oRPC 1.17 is stable). The MCP surface is a trial and
  not the send path, so a pinned beta with a canary test is acceptable there; if it does not hold, the MCP
  SDK takes the same Zod schemas and the procedures do not change.

## schema.org for what we already hold

Every row is data the database or the catalogue already has; the site writes none of it as JSON-LD
today (Open Graph only). One pure mapper per page, from the contract to a schema-dts type.

| What | Held in | schema.org | Properties | Page |
|---|---|---|---|---|
| The publication | site config | `NewsMediaOrganization`, `WebSite` | `name`, `url`, `logo`; the Trust Project policies as pages it links: `publishingPrinciples` (how an issue is made), `verificationFactCheckingPolicy` (COHERENCE and REPAIR), `correctionsPolicy` (revisions), `noBylinesPolicy` (AI-written), `diversityPolicy` (source balance and its gaps), `ownershipFundingInfo` | every page, as `publisher` |
| An issue | `issues`, `runs` | `PublicationIssue` in a `Periodical`; the page a `CollectionPage` | `datePublished` (revision 1), `dateModified` (the latest), `issueNumber`, `hasPart` (its stories), `correction` (`CorrectionComment`) for a revision readers could have seen | `/issues/:date` |
| A story | the selections; `story_sources` | `NewsArticle` | `headline`, `abstract`, `datePublished`, `author` and `publisher` (the publication), `digitalSourceType` `TrainedAlgorithmicMediaDigitalSource` (on `CreativeWork` since schema.org took IPTC's vocabulary), `isBasedOn` (its source articles), `about` (Media Topics, later) | the issue page |
| A source article | `articles`, `story_sources`; page data from step 7 | `NewsArticle` | `url`, `headline`, `datePublished`, `publisher` (the source), `author` (`by`), `genre` | inside `isBasedOn` |
| A source | `sources.json` | `NewsMediaOrganization` | `name`, `url`, `areaServed`, `knowsLanguage`; the bias rating has no schema.org property and stays ours | `/sources`, an `ItemList` |
| A thread | `thread_state`, `thread_updates` | a `CollectionPage` whose `mainEntity` is an `ItemList` of `NewsArticle` updates | `dateCreated`, `dateModified`, `creativeWorkStatus` (active, dormant); merged is the existing redirect | `/threads/:id` |
| A thread question | `thread_question_state` | `Question` | `text`, `dateCreated`, `answerCount`; once resolved, `acceptedAnswer` (`Answer`: `text`, `dateCreated`) | the thread page |
| The archive, search | `issues`, `story_sources` | `CollectionPage` + `ItemList`; `SearchResultsPage` | - | `/`, `/search` |
| A run's provenance | `runs`, `model_calls`, `prompts` | none fits; W3C PROV-O names it (Activity, Entity, Agent, `used`, `wasGeneratedBy`) | model, prompt versions, cost, sources read | a "how this issue was made" block, if built |

The publication row is where the transparency Sean wants to lead with becomes machine-readable: the
policies are the Trust Project's indicators, and each points at a page that says what we do.

## Generated, not written

Our code should be the views, the rules and the renders; the rest is generated from a schema someone
else maintains, or from the code itself so it cannot drift.

| Thing | From | With | Status |
|---|---|---|---|
| Postgres row types | the live schema | kysely-codegen (`make schema-types`) | in use |
| Model output formats | Zod | `z.toJSONSchema` | in use |
| ninjs profile types | IPTC's JSON Schema 2020-12 | json-schema-to-typescript at build, `Pick` our fields; ajv validates in a test | step 2 |
| Layer and module graph, and its rules | the imports | dependency-cruiser (rules fail CI; `--output-type mermaid` draws the graph) | step 2 |
| Typed config | one Zod schema of the env | `z.object(...).parse(process.env)` replaces the hand checks in `ops/env.ts`; `z.toJSONSchema` lists the variables for `docs/operations.md` | step 5 |
| Context and container diagrams | Mermaid in this doc | GitHub renders it; LikeC4 only if the diagrams outgrow one file | here |
| schema.org types for our JSON-LD | schema.org | schema-dts 2.1 (types only, no runtime) under one pure mapper per page | step 8 |
| Design tokens | `design/tokens.css` | Tailwind v4's `@theme` reads it for the web, and the email takes the same values; Style Dictionary only if a third consumer appears | step 10 |
| Interactive components | shadcn | its CLI copies them in; ours to maintain after | step 11 |
| The site's procedures: MCP tools, HTTP and OpenAPI, the typed client | one oRPC router over Zod | `@orpc/mcp` (beta, pinned, canary), oRPC's OpenAPI generator, `@orpc/tanstack-query` | steps 12, 11 |

## Shapes and paradigms

| Shape | Use it for | Not for |
|---|---|---|
| Domain-driven design, strategic | the domains above as bounded contexts, one language per context (a "story" is not a "cluster"), anti-corruption adapters at every outside system | - |
| Domain-driven design, tactical | value objects (`ArticleId` is already branded); the few things with identity over time: Run, Thread, Issue | aggregates and repositories around a data pipeline; a stage is a function, not an object |
| Functional core, imperative shell | views, rules and renders as pure functions over immutable, schema-checked values; activities as the shell | - |
| Declarative | schemas (Zod, ninjs), policy as data, SQL, templates (MJML today, JSX next), prompts | the workflow, which Temporal runs as deterministic code |
| Object-oriented | adapters with state: `ArtifactStore`, the clients | domain rules |
| Logic programming, rules engines (Datalog, OPA, CEL) | nothing yet: the deterministic rules are a handful of predicates, and the judgement rules need a model | - |
| Behaviour-driven | each F requirement gets scenario-named vitest tests ("given a source-cut summary, the story never mentions the source"), traced to its F id | Gherkin tooling (`@amiceli/vitest-cucumber` exists): a second language for one reader |
| Property-based | the cross-seam invariants (step 4) | - |
| State machines | lifecycles as discriminated unions with pure transitions; the database enforces what readers depend on, views derive what can be computed, Temporal runs the process | XState in place of Temporal: XState is an in-memory statechart library; Temporal is durable execution (state, timers and retries that survive a crash or a deploy, the history, replay). XState would need all of that built around it. Inside a workflow it would be a second model of the same state. It fits client UI state if the site grows any |
| A build system | the run as a graph of stages whose outputs are keyed by a hash of their inputs (input artifacts, prompt, model, effort), like Make or Nix: reuse only on a matching key | - |

The last row is a gap. Each stage decides reuse by hand, thirteen times, three ways: COHERENCE, REPAIR and
PREHEADER compare their input; SELECT, WRITE, CLUSTER, RECAP, FULLTEXT, ATTRIBUTE, GNEWS and WEEKLY RECAP reuse
any stored output; ASSEMBLE and RENDER quarantine on a difference. A run resumed after an upstream
change can therefore pair a new corpus with an old selection. One keyed reuse in the shell replaces all
thirteen and makes resume correct by construction.

## Considered and not adopted

- **json-render for the fixed issue:** its layout is not data, so `SelectionsSchema` is already its spec;
  json-render enters with the personalised issue (step 12), where a model does choose the layout.
- **TanStack Start now:** no feature needs client state yet; see the UI stack, step 4.
- **`LiveBlogPosting` for threads:** it describes real-time coverage of an event; a thread is dated daily
  updates.
- **`FAQPage` and `QAPage` markup for thread questions:** Google's rich results for those are for other
  kinds of page (government and health FAQs; forums where users answer). The questions are marked up as
  `Question` for meaning, not for a rich result.
- **OpenLineage for run provenance:** a lineage service for many pipelines; PROV-O's names are enough.
- **ODCS, Anthropic Citations:** see Adopt.

## Contract inventory (as of 47df6dc0)

| Seam | Input | Output schema | Rules in code | Rules in the prompt only |
|---|---|---|---|---|
| fetch | feed XML | `Fetched` type, unchecked | link required, safe URL, 20,000-char raw guard | - |
| prepare | `Fetched[]` | none: CSVs + index | dedup at 0.8, link scrub, 1,500-char summary cut | - |
| cluster-extract | rows | `ExtractItemsSchema` (`cluster/tags.ts`) | batch scope, fallback at most 25% | English tags |
| select | all articles, clusters, recaps | `SelectedSchema` (`contracts/selected.ts`) | ids known, non-empty | must-know at most 6, should-know at most 14 |
| fulltext | selected ids | none (`id -> text`) | sentence cut + `[truncated]`, SSRF guard | - |
| write | the story's own articles + full text | `BranchDraftSchema` (`contracts/draft.ts`) | no ids outside its evidence, fields non-empty, issue budget | no fabrication, no added precision, no asserted causation, the cut-off rule |
| coherence | cited articles | `CoherenceReportSchema` (`contracts/`) | every story covered | three probes, cited only |
| repair | cited articles + requests | `RepairedSchema` (`contracts/repair.ts`) | flagged fields only, recheck must pass | correct or delete, never add |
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
| The article record | IPTC ninjs 3.2 ("News in JSON"), a profile: `headlines`, `descriptions`, `bodies`, `by`, `infoSources`, `genres`, `subjects`, `language`, `firstCreated`, `altIds`, `digitalSourceType` | Field names for `contracts/article.ts`; a test validates a corpus against IPTC's JSON Schema 2020-12 with ajv. The models never read ninjs; they read a render. | N6 |
| Page metadata | schema.org `NewsArticle` read with extruct (pinned, canary) in the Python worker | `by`, `genres` (`OpinionNewsArticle`), `infoSources` (an AP byline), `isAccessibleForFree`; 17 of 24 sources sampled publish it | F6 F9 |
| Text boundaries | `Intl.Segmenter` (Unicode UAX #29, built into Node) | Word and grapheme boundaries for every cut, including scripts without spaces; replaces the regexes in `fitSummary` | F4 N6 |
| Text identity | Unicode NFC (UAX #15) once at prepare | One normal form before dedup and matching (today NFKC/NFKD in three places) | F2 |
| URL identity | WHATWG URL (`new URL`) plus a tracking-parameter list | Replaces the regex `canonicalUrl` for dedup | F2 N6 |
| Language | BCP 47 tags, from the feed's `<language>` and the page | ninjs `language`; tells WRITE what it translates | F4 |
| Claim to evidence | W3C Web Annotation `TextQuoteSelector` shape (`exact`, `prefix`, `suffix`) | COHERENCE claims and attribution quotes point at text a substring check can confirm | F4 F5 |
| Properties | fast-check 4 + `@fast-check/vitest` | The cross-seam properties above; arbitraries by hand (Zod bridges are stale) | N5 |
| Topics (later) | IPTC Media Topics | A controlled vocabulary for cluster keywords and interest priorities; an editorial change | F3 |

Skip: oRPC between stages (the seams are Temporal activities, already typed calls; for the site see the
UI stack), data-contract standards such as ODCS (for many teams, not one box), Anthropic Citations
(Messages API only, against N3). schema-dts moved to Generated, now that the site writes JSON-LD.

## Gaps the requirements pass found

1. **Robots rules (N9).** Full-text fetching does not read `robots.txt` (RFC 9309). The IETF AIPREF drafts
   (`draft-ietf-aipref-vocab`, `-attach`, which adds a `Content-Usage` rule to RFC 9309) are not RFCs yet:
   watch them, honour `robots.txt` now.
2. **Polite fetching (N9, N1).** Feeds are fetched without conditional requests (`ETag` / `If-Modified-Since`,
   RFC 9110); the Guardian already refuses a bare client.
3. **AI disclosure (N9, F10).** EU AI Act Article 50(4) applies from 2 August 2026 to AI-generated text published
   on matters of public interest unless a person holds editorial responsibility. The site already says
   "Written by Claude" / "AI-written"; check the email says it too, and mark it machine-readably (ninjs
   `digitalSourceType`, schema.org on our pages).
4. **Unsubscribe (N9).** `broadcast.ts` sets no `List-Unsubscribe` / `List-Unsubscribe-Post` (RFC 2369,
   RFC 8058); confirm Resend's broadcasts add both, from the raw headers of a received issue.
5. **Our own pages (F10, N13).** Pages carry Open Graph only; "schema.org for what we already hold" maps
   every table the site reads, at no model cost.
6. **Old runs.** Resume, the judge fixtures and the gate read the four legacy artifacts; the corpus loader
   must read them for as long as one can be resumed.
7. **Story identity (F5).** After WRITE a story has no id; checking and repair match results back by
   article ids and a normalised headline.
8. **Send order (F8).** The send's states move only through conditional UPDATEs in one file; the database
   would accept any order.
9. **An alpha in the send path (N6, N10).** The email renders with MJML 6.0.0-alpha.1.

## Plan

Two rules: expand, migrate, contract; and a commit is either a refactor (the models' input byte-identical
to a snapshot of run 378) or a behaviour change (replayed per N5), never both. All of it is inside
activities, so the workflow's command sequence does not change.

| Step | Kind | What | R |
|---|---|---|---|
| 0 | behaviour | Replay SELECT on run 378 for 841d35e8..b5d57952, then deploy or not. Done 2026-12-05: within the control's spread (`evals/experiments/2026-12-05-summaries-select/`) | F4 N5 |
| 1 | test | Snapshot what SELECT, WRITE, COHERENCE and REPAIR receive on run 378. Done 2026-12-05: `digest/src/gate/stage-inputs.test.ts`, run 378's inputs whole (444 KB), 18 calls; REPAIR on the report with its first summary failed, since none did | N5 |
| 2 | refactor | Domain: `contracts/article.ts` (ninjs profile); data: `loadCorpus(store, runId)` from the four legacy artifacts; ninjs types generated from IPTC's schema, ajv test; dependency-cruiser with the layer rules | N6 |
| 3 | refactor | Per stage, one commit each, snapshot unchanged: `view` and `check` into the domain, `render` into the model UI, the activity left as the thin shell; then the six CSV parsers go | N6 |
| 3b | behaviour | The story's plan index carried through WRITE, COHERENCE, REPAIR and ATTRIBUTE outputs; results matched by id, `resultMatches` and `storyKey` go; a story held as a union of its states; COHERENCE and REPAIR replayed | F5 N6 |
| 4 | test | fast-check properties: cited ids resolve to an article and a URL; same text for WRITE and COHERENCE; no URL, no unmarked cut; the run transition table and the `runs_transition` trigger agree on every pair; every send transition | F4 F8 N7 |
| 5 | behaviour | Policy as data: SELECT caps as a code rule (count past overruns first), env as one Zod schema; a run-health alarm for talk about the sources | F3 F4 N6 |
| 6 | behaviour | Presentation out of data: unescaped text, `truncated` as a field, the marker in render; cuts through `Intl.Segmenter`; NFC at prepare | F4 N6 |
| 7 | behaviour | prepare writes `corpus.json`; the Python worker adds `by`, `genres`, `infoSources`, `isAccessibleForFree` from schema.org; robots.txt honoured | F6 F9 N9 |
| 8 | behaviour | The site writes the schema.org mapping (schema-dts, one mapper per page), with `dateModified` and `correction` from revisions and the policy pages the publication links; conditional feed requests; unsubscribe and disclosure checks; email size as a pre-send check; axe-core on rendered fixtures | F10 N9 N10 N11 N13 |
| 8b | behaviour (resume only) | One input-keyed reuse in the activity shell replaces the thirteen hand checks; a resume after an upstream change reruns what it must | N4 N5 |
| 9 | contract | Stop writing the legacy artifacts once no reader and no resumable run needs them | N6 |
| 10 | spike, then behaviour | React components typed by contract slices; the email on React Email, adopted only if runs 344-353 and 378 stay under the clip with margin and the screenshots match; then the web pages server-rendered from the same components on Hono | N6 N10 N11 |
| 11 | only with a feature that needs it | TanStack Start, shadcn, and oRPC's typed client over step 12's router; the issue page readable with JavaScript off; page weight measured against today | N11 N13 |
| 12 | spike, then a decision | A read-only remote MCP server on the site: issue, thread and search tools as an oRPC router served through `@orpc/mcp`; a json-render catalog of the step 10 components served as an MCP App; specs carry story ids only; tried from Sean's own Claude and ChatGPT | F11 N14 |

Status, 2026-12-05 (`docs/decisions.md` has the reasons; a later entry wins):

| Step | State |
|---|---|
| 0-2, 4, 5, 7, 8b | done |
| 3 | done; 3b running |
| 6 | done as narrowed (NFC, `truncated` a field); unescaped corpus text running |
| 8 | done; no conditional feed requests; `correction` and the policy pages wait for Sean's text |
| 9 | done (c4e37df0): prepare writes only `corpus.json` |
| 10 | email done (React Email); web issue page running, site pages next |
| 11 | waits for a feature that needs client state |
| 12 | dropped until oRPC 2 is stable (restore from 40a4fc56) |

Step 10 needs step 6 first: a component takes contract values, not escaped HTML. Steps 8, 10 and 11 are
independent of the corpus work and can go in any order after it.

Not in scope: the Messages API (N3); Media Topics until steps 1-7 land; changing what SELECT reads beyond
what step 0 already measures.

## Sources

- IPTC ninjs: https://iptc.org/standards/ninjs/ ; schema 3.2: https://iptc.org/std/ninjs/ninjs-schema_3.2.json
- IPTC Media Topics: https://iptc.org/standards/media-topics/
- W3C Web Annotation selectors: https://www.w3.org/TR/wpub-ann/
- EU AI Act Article 50: https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50 ; FAQ:
  https://digital-strategy.ec.europa.eu/en/faqs/transparency-obligations-under-article-50-ai-act
- schema.org `digitalSourceType` (on `CreativeWork`, IPTC values): https://schema.org/digitalSourceType ;
  Trust Project properties: https://schema.org/NewsMediaOrganization
- json-render: https://json-render.dev ; React Email: https://github.com/resend/react-email
- TanStack Start selective SSR: https://tanstack.com/start/latest/docs/framework/react/guide/selective-ssr
- IETF AIPREF: https://datatracker.ietf.org/doc/draft-ietf-aipref-attach/ ; https://www.ietf.org/archive/id/draft-ietf-aipref-vocab-08.html
