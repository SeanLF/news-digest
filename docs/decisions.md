# Decisions

Dated, append-only. A changed decision is a new entry that supersedes the old one. Entries before 2026-12-01 were
backfilled from session notes; the fuller record of that time is `docs/2026-09-24-web-tier-and-ops-decisions.md`
and the other dated docs.

- 2026-07-18: No narrated-audio edition. It was explored and shown feasible on the box, then dropped before any code.
- 2026-07-22: COHERENCE repairs a flagged story instead of dropping it (`REPAIR_ENABLED=true`), and fails closed. Kept on after the week-one review on 2026-08-01 (6 of 6 repairs kept).
- 2026-07-26: WRITE does not get the thread delta, and the story-ordering refactor is off: the PoC showed no effect, and WRITE already had the fact in its own summary.
- 2026-07-28: The 14 thread relabels proposed after the article-id leak were refused (Sean's call).
- 2026-08-21: A source that stops working is parked with `active: false` in `digest/catalogue/sources.json`, not deleted.
- 2026-09-03: should_know stories carry no `why_it_matters` (Sean's call, run 285 review).
- 2026-09-16: Jev (TypeSafe) is not used for COHERENCE, clustering or SELECT; measured and dropped. Don't re-evaluate it without new facts.
- 2026-09-25: Model calls are traced to PostHog AI Observability in privacy mode; the `model_calls` table stays the record. Supersedes the 2026-08-30 decision to adopt no tracing backend.
- 2026-09-29: Duplicate stories are prevented by an issue budget at WRITE; the SELECT merge rule tried for it is reverted.
- 2026-09-29: No "also" sidebar folding stories under a lead: the grouper PoC failed its pre-registered gates; parked.
- 2026-10-07: Haiku 5.5 runs eight stages (bd17960); kept after ten runs (2026-10-17, about $2.49 an issue).
- 2026-10-27: Dependencies move to their newest release at least three days old (Dependabot `cooldown: 3` and the manual bumps' `--before`/`exclude-newer` cutoff). A security advisory bypasses the cooldown, since the deploy's osv-scanner refuses the day it lands.
- 2026-11-01: No clips stage for repeated stories: it failed a fresh 37-run gate; parked on branch `poc/clips-check`.
- 2026-12-01: Production bills model calls to the API credit (`ANTHROPIC_API_KEY` on the box, from 1Password); the dev stack and `make judges` stay on the Claude plan's OAuth token. A green local run therefore says nothing about production's authentication; the prod worker's SDK init (`apiKeySource`) does.
- 2026-12-01: Postgres major upgrades run in place with pgautoupgrade's one-shot mode (`pg_upgrade --link`), rehearsed first on a restored backup with Temporal on top, in a stop window outside 10:00-11:45 UTC. The rollback is a copy of the volume taken just before; logical replication is not worth its moving parts for a once-a-day pipeline.
- 2026-12-01: The Codex judge's version moves by hand within the range promptfoo's codex-sdk provider accepts (`bin/tests/test_codex_judge_pins.py`); the CLI and the SDK share one version.
- 2026-12-01: The judges' planted-defect control runs once per judge version (a fingerprint of the judge's config, rubric, prompt and scoring code, control fixture and versions), not once per fixture; a judges run with any rep missing is incomplete, never a pass.
- 2026-12-01: No run that spends tokens before a deploy. The tests, the deploy's own worker-polling check and the first production run with its alerts carry it; `make digest-start LIMIT=N` exists for a deliberate check when a change touches how a model is called.
- 2026-12-01: COHERENCE keeps reading full article text. A sentence-excerpt arm cut its cost by 70% but failed the pre-registered agreement rule and missed real defects (branch `exp/coherence-evidence`, `evals/experiments/2026-12-01-coherence-evidence/` there).
- 2026-12-03: The run's time is one value, seanfloyd-infra's `news_digest_run_at` (HH:MM UTC): the worker reads it as `DIGEST_RUN_AT` to build the Temporal schedule, and the healthchecks.io cron is built from it. The deploy guard and the catch-up after a paused slot ask Temporal for the schedule's next run instead of holding a time. A change is `tofu apply`, then `make deploy`. Moved from 10:25 to 11:25 UTC the same day.
- 2026-12-05: Model stages stay on the Claude Agent SDK, not the Messages API: the dev stack runs them on the Claude plan, and a direct API call would make every local test of a change a billed call.
- 2026-12-05: Feed summaries reach the model whole up to 1,500 characters (fetch keeps up to 20,000 raw characters only as a guard); a longer one is cut at its last whole word, and one the source itself cut off with a trailing ellipsis keeps every word, and both end in ` [truncated]`, the marker full text already used. Whole words, not sentences: a sentence-end cut mistook "U.S." and "Mr." for sentence ends and threw away the facts in a partial last sentence. A missing final full stop is not a cut: standfirsts (FT, Globe and Mail, The Economist) end without one. COHERENCE and REPAIR get only the articles the stories cite, which is the only evidence their prompts accept.

## 2026-12-05 — Node 26 runs the TypeScript; no tsc build

The worker, its CLIs and the eval harness run `node src/*.ts` (Node strips the types); `tsc` only typechecks. The
code keeps to syntax Node can strip (`erasableSyntaxOnly`, `verbatimModuleSyntax`) and imports name the `.ts`
file. An entry point checks `import.meta.main`, never its own file name. The site stays an esbuild bundle (one
file, no `node_modules` in its image). seanfloyd-infra's `bin/deploy-digest` runs `src/cli/*.ts`, falling back to
`dist/cli/*.js` in images built before e577001f, so rollbacks to them still work.

## 2026-12-05 — Step 3b (stories matched by plan index) deferred

The contracts plan's step 3b would carry each story's plan index through WRITE, COHERENCE, REPAIR and ATTRIBUTE
and match results by it, replacing the match by article set or headline. Measured on all 172 stored runs: two
stories shared an article set once (run 225) and a headline never, and no coherence call is recorded as rejected
for an unmatched story. The fix changes the checker's prompt and output schema (a replayed behaviour change) for
one collision in 172 issues, so it waits until a collision recurs or step 9 removes the old artifacts anyway.

## 2026-12-05 — Step 6 (presentation out of data), measured and narrowed

On the 49,093 articles of runs 301 onward: none is outside NFC, 24 (0.05%) are in a script written without spaces
(Japanese, Chinese, Thai), and in 172 stored drafts the models never copied an HTML entity into their output (render
escapes with escape-goat either way). So: NFC at prepare becomes a guarantee (it changes no stored article); the cut
stays at whitespace (an `Intl.Segmenter` word cut also moves English cuts to punctuation, changing every model's
input for 24 summaries); prepare's HTML escaping stays until a replay shows unescaped input matters; `truncated`
becomes a field with step 7's corpus file, where the clean text is stored.

## 2026-12-05 — Step 8: no conditional feed requests; structured data links only pages that exist

Conditional requests (ETag, If-Modified-Since) would save 36 requests a day, and a 304 on the day after a run that
failed past fetch would lose that feed's articles for good; not worth it at one fetch per feed per day. The
schema.org mapping names the site's existing pages (`/sources`, `/privacy`) and no ethics or corrections policy,
which the site does not have and which is Sean's to write; `correction` waits for stored correction text.

## 2026-12-05 — Step 9 waits for a deploy; unsubscribe headers are Resend's; MJML 5 is no way off the alpha

- **Step 9 (stop writing the legacy files) is the contract half of expand, migrate, contract.** The migrate half is
  done: every model input built from articles reads `corpus.json` through `loadCorpus` (SELECT was the last to read
  stored `articles_N.csv`). The CSVs stay written until this code is deployed and no run prepared before it can be
  resumed; the tooling over old runs (grounding, judge fixtures, stage replay) reads them. `article_index.json` is not
  legacy: it carries the wire fields and URLs the corpus does not.
- **Gap 4, unsubscribe headers.** Resend's documentation: when the email carries `{{{RESEND_UNSUBSCRIBE_URL}}}`, Resend
  adds `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058). The `NO_UNSUBSCRIBE` pre-send check holds a run
  whose email lacks the placeholder. Confirming from a received issue's raw headers needs Sean's inbox.
- **Gap 9, MJML 6.0.0-alpha.1.** No stable MJML 6 exists (5.4.1 is the newest stable). Today's renderer on MJML 5.4.1
  gives 1.5 times the bytes of the alpha on runs 341-353 and 378 (74-85 KB against 49-56 KB in the harness), which on
  production's 66-76 KB emails means 100-115 KB, past Gmail's clip. The alpha stays until step 10's spike says
  otherwise.

## 2026-12-05 — Steps 10-12: React Email kept, web half and step 11 deferred, MCP on the official SDK

- **The email on React Email (Sean, 2026-12-05: "keep react-email").** The spike (`evals/experiments/2026-12-05-react-email/`)
  passed its gate: 0.87-0.88 of the alpha's bytes, identical text and links, matching screenshots on desktop and phone.
  Components are `createElement` calls in `.ts`, since Node 26 does not transform JSX. Cost accepted: about 72 MB in
  `node_modules`, mostly react-email's preview tool, which the worker never imports. Preact was weighed and refused:
  React Email's components need React, so the tables would be written by hand.
- **The web half of step 10 is deferred.** The web issue page renders from `digest/templates/` through `render/web.ts`.
  Moving it onto the email's components changes nothing a reader sees, and the components are email tables. Revisit
  when a page needs a component the email already has.
- **Step 11 is not started.** The plan allows it "only with a feature that needs it"; none does.
- **Step 12 is on the official MCP SDK.** `@orpc/mcp` exists only as oRPC 2.0 betas. `/mcp` serves five read-only tools
  through `@modelcontextprotocol/sdk` 1.32.2. The json-render catalog (an MCP App) waits for Sean's trial from his own
  Claude and ChatGPT, which needs a deploy.

## 2026-12-05 — The production worker runs a bundle (supersedes part of "Node 26 runs the TypeScript")

Sean, 2026-12-05: "do the idiomatic ts ecosystem move. keep react email". react-email 6 declares its preview CLI's
tools (esbuild, socket.io, babel) as runtime dependencies, and the worker image refuses a dev tool in its production
install. The worker image now runs `dist/worker/main.js`, an esbuild bundle that inlines dev dependencies, tree-shaken,
with a prebuilt Temporal `workflowBundle` (Temporal's recommended production path). Development, tests and the CLIs
the deploy runs in the image still run `src/*.ts` directly; a dependency-cruiser rule keeps those CLIs off react.

## 2026-12-05 — Full text does not honour robots.txt (Sean: "do not honour robots.txt")

Reverses the robots.txt half of 68ff4736: full text fetches the page whatever the host's robots.txt says, as it did
before. Tracking parameters are still dropped before the fetch. Protego is no longer a dependency.

## 2026-12-05 — The MCP tools are an oRPC contract (supersedes "Step 12 is on the official MCP SDK")

Sean: the tools "look hand-rolled vs from contracts or orpc". The plan already accepted a pinned beta for the MCP
surface; refusing `@orpc/mcp` for being a beta was a misreading. `contracts/archive.ts` holds the five procedures with
Zod input and output schemas; `site/mcp.ts` implements them and `@orpc/mcp` 2.0.0-beta.54 serves them on
`@modelcontextprotocol/server` 2.4.0, pinned with a canary test. Results are structured (JSON text plus
`structuredContent`, MCP's form for structured output); a missing issue or thread is a `NOT_FOUND` error. The tool
metadata (`mcp.tool`) lives on the contract, so `contracts/` may import `@orpc/contract` and `@orpc/mcp`.

## 2026-12-05 — No MCP endpoint until oRPC 2 is stable (supersedes "The MCP tools are an oRPC contract")

Sean: "drop mcp for now until orpc 2 is out". `/mcp`, its contract, the oRPC 2 betas and the MCP server packages are
removed (the last tree with them is 40a4fc56). When oRPC 2 is stable, restore it from that commit on the stable
release; the personalised issue (json-render) waits with it. Agents keep `llms.txt`, `llms-full.txt` and the Markdown pages.

## 2026-12-05 — Step 9 contracted: prepare writes only corpus.json (supersedes "contract waits for a deploy")

Sean: "why don't you finish step 9 now". Waiting for a deploy protected one case: a rollback in the middle of a run,
then resuming that run on the old code. That case now costs a fresh start of the day's run instead of a resume. Prepare
writes `corpus.json` only; `article_fulltext.json` stays full text's output. Tools that read stored runs (fixture
export, grounding, stage replay, cited files) render the CSV the model saw from the corpus, and read the stored
`articles_N.csv` of old runs and committed fixtures. `loadCorpus` keeps its legacy fallback for old runs.

## 2026-12-05 — Lessons are closed; decisions and mistakes carry them

Sean: "lessons can probably be stopped in favour of decisions/mistakes". `docs/lessons/` stays as read-only history
(code and docs cite its files); a new lesson is a decision entry or a mistakes row.

## 2026-12-05 — The corpus holds plain text; WRITE's full text comes from the corpus (supersedes part of step 6)

Sean asked for the remaining smells to go. Prepare stores titles and summaries unescaped; the model-input renders
escape, so what models read is unchanged except two kinds of difference, both accepted without a replay: two
summaries of run 378 (legacy data) lose half an entity the old pipeline's cut left (`&quo`), which `loadCorpus` now
drops from legacy fields, and the full-text object in two WRITE inputs is in numeric id order (same keys, same values).
WRITE renders its full-text file from the corpus and no longer reads `article_fulltext.json`. `planBatches` loses the
argument it ignored and prepare returns nothing; activity arguments are not part of Temporal's determinism check.

## 2026-12-05 — mise tasks replace the Makefile

Sean: "migrate to mise tasks off make", following seanfloyd.dev, third-cut and dispatch. `mise.toml` and `mise-tasks/`
hold the 33 commands in groups (`ci`, `dev:`, `digest:`, `eval:`, `db:`, `web:`, `prod:`), tagged `spend` (calls a
model), `prod` (touches production) and `dev` (needs the dev stack). `prod:deploy` and `prod:rollback` confirm and ask
for Touch ID as seanfloyd.dev's do; `INFRA_DIR` defaults to `../seanfloyd-infra`. Older entries that name `make`
targets mean the task of the same name.

## 2026-12-05 — Step 3b: stories carry a plan id `S{n}`; COHERENCE echoes it (supersedes "Step 3b deferred")

Sean: "3b can start". Code assigns each planned story `S{n}` from its plan index; WRITE, COHERENCE, REPAIR and ATTRIBUTE
results and the story's lifecycle (`contracts/story.ts`: drafted, checked, repaired, dropped) are keyed by it, and
production no longer matches by article set or headline. COHERENCE's output schema requires `story_id`; a missing or
unknown id rejects the check as an unmatched story did. Gate (planted defects, REPS=3, inline-grep and read-loop): 8/8
recall on every rep in both arms, false drops 2 in treatment against 5 in control; $6.37 with a skipped replay of run
378 (the clone predates the `input_key` migration). Story ids are internal ids: stripped and caught by the leak check.
Open: REPAIR fixes several stories in one call and still matches its patches by article set inside that call; giving
it the id changes its prompt and needs a REPAIR replay, which `stage-replay` cannot do yet.

## 2026-12-05 — COHERENCE checks "how reporting varies" angles; a failed angle is dropped

Sean: "should we add coherence/repair on the how reporting varies as well then?" Run 331 shipped a repaired summary
next to an angle that still misquoted Deutsche Welle. COHERENCE now checks each must_know angle against only the article
its `article_id` names (`failed_angles` on the result); assemble drops a failed angle (recorded as `dropped_angles` in
`repair_resolution.json`), and the section goes when none is left. Angles never go to REPAIR, and an angle-only failure
leaves the story passed. Gate (planted, REPS=3, both shapes): 8/8 recall on every rep in both arms, false drops 2 vs
control's 3, the 2 planted angle defects caught on 6 of 6, clean angles failed 0 of 6; $5.00. Angle claims stay out of
ATTRIBUTE's input and the sources box for now.
- 2026-12-08: The JavaScript projects (`digest/`, `evals/`, `web-check/`) use pnpm, pinned in `mise.toml` and each
`packageManager`, each with its own `pnpm-lock.yaml`. Each `pnpm-workspace.yaml` holds what npm needed by hand:
`minimumReleaseAge: 4320` is the three-day cooldown (supersedes 2026-10-27's manual `--before` cutoff; Dependabot keeps
`cooldown: 3`), `saveExact` the exact pins, `supportedArchitectures` the macOS and Linux binaries the 18
`optionalDependencies` pins kept in npm's lock, and `allowBuilds` the install scripts npm also never ran. A security fix
inside the cooldown goes in `minimumReleaseAgeExclude` by exact version.
- 2026-12-21: The issue always shows the writer's summary; a thread day adds only the "Ongoing · day N" link. Until now
the thread's top three facts replaced the summary (080dbde8), text COHERENCE never saw and that came from the whole
cluster. Run 394 led a Hezbollah rally story with the Beirut port blast. Over runs 307-393, 150 of 508 such paragraphs
(29.5%, in 76 of 87 runs) held a fact citing none of the story's published sources; the rule set before counting was to
delete above 5%. "What's new" stays on the thread page. A blind judge on 80 stories
(`evals/experiments/2026-12-21-thread-body/`): the summary always reports the headline's claim (the thread's text missed
it in 7) and always has something new; off-story sentences drop from 21 stories to 14, not to zero. Not addressed: the
join that put both events in one cluster, a second event the writer folds in, and off-story facts on the thread page.
- 2026-12-22: Sonnet 5.6 at medium effort writes, fact-checks and repairs; SELECT stays on 5.5 (5.6 cost three times as much there and
chose no better). On 24 past issues in two sets, judged blind, 5.6 in all three steps left 9 and 14 confirmed errors, none serious,
against 49-50 and 55-62 for production. Evidence: `evals/experiments/2026-12-22-sonnet-5-6/results.md`.
- 2026-12-22: Thread synthesis is told which story its thread follows (the thread's headlines and today's), and leaves out facts of other
stories. Facts of another story on thread pages fell from 43 to 4 and from 18 to 3 on two sets of 12 issues. Not addressed: a thread
that has already drifted into two stories, and two stories of one day claiming the same thread.
