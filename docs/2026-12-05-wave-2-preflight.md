# Wave 2 pre-flight (steps 2, 3, 8 of the contracts plan)

The `how-we-make-work` pre-flight for `docs/2026-12-05-corpus-and-stage-contracts.md`. A task card is written only
from a checked line below.

## Checked

| Assumption | How checked | Result | Unlocks |
|---|---|---|---|
| What the four stages receive can be captured byte for byte | `stage-inputs.test.ts` captures run 378 twice | identical | step 1's snapshot is the refactor check |
| The snapshot fails on a change a model would see | a line appended to `agents/select.md` in a throwaway container | fails; an edit to the front matter does not, which the model never sees | same |
| The workflow imports only types from the activities | `grep` of `digest/src/workflow/*.ts` imports | types from `activities/index.ts`, plus `THREAD_CONTEXT`; no stage helper | guardrail: `git diff --exit-code main -- digest/src/activities/index.ts digest/src/workflow` |
| The four stage refactors of step 3 touch disjoint files | each stage's imports | **no**: WRITE imports SELECT's `SelectedSchema`, COHERENCE imports WRITE's, REPAIR imports COHERENCE's `Draft` and `cited.ts`, ATTRIBUTE imports all three | step 2 moves the shared schemas into `contracts/` first; COHERENCE and REPAIR are one run |
| CSV parsing sites | `grep csv-parse` | prepare, cluster, cited, select, write, run, and `gate/grounding-inputs.ts` | step 3's last card (Haiku) after `loadCorpus` lands |
| ninjs is current and usable | fetched `ninjs-schema_3.3.json` (approved October 2026; the plan doc named 3.2) | JSON Schema 2020-12, CC BY 4.0 (in the schema's description); root `unevaluatedProperties: false`, item objects `additionalProperties: false`; only `uri` required | our fields cannot ride inside the ninjs object: the contract wraps it |
| The tools run here | ajv 8.20.0 and dependency-cruiser 18.9.0 installed (exact pins, three-day rule); depcruise over `src` with the tsconfig | every module resolves; the workflow's imports listed as above | step 2b's checks |
| Every importer of a moved name is known | 2a's run stopped on `ResolutionDoc` in `attribute.ts`, which the lead's grep missed | added; the skill now says grep each name | 2a landed |
| Run 378's inputs may sit in the public repo | `gh repo view`: public; `evals/fixtures/gate` already holds prod runs of the same kind | published news text, scrubbed of URLs | fixture committed (0c44d7ed) |

## Order that follows

1. Step 2a (Sonnet, one run): move `SelectedSchema`, `Selected`, `DraftStory`, `BranchDraftSchema`, `Draft`,
   `CoherenceReport` and the repair request types into `digest/src/contracts/`, importers updated, no behaviour.
   Check: `stage-inputs.test.ts` unchanged, CI, the guardrail above.
2. Step 2b (lead), decided:
   - `contracts/article.ts`: `Article = { id, sourceId, ninjs }` (no `truncated` yet: summaries and full text mark a
     cut differently, ` [truncated]` and `\n[truncated]`, and step 6 makes it a field), where `ninjs` is a Zod object of the
     fields we hold, named as ninjs 3.3 names them: `uri` (the article URL), `headlines` (`role: "main"`),
     `descriptions` (`role: "summary"`), `bodies` (`role: "main"`, `contentType: "text/plain"`, the full text when
     fetched), `firstCreated`, `altIds` (`role: "digest-article-id"`, the `A12` id). `by`, `genres`, `infoSources`,
     `language` and `digitalSourceType` wait for step 7, which fetches them. Written by hand in Zod, not generated:
     the subset is small, and the check is ajv against IPTC's own schema, vendored with its licence line.
   - `loadCorpus(store, runId): Promise<Article[]>` in `digest/src/store/`, from `articles_N.csv`,
     `article_fulltext.json` and `article_index.json`; the stages keep reading their files until step 3.
   - dependency-cruiser rules: `contracts/` imports only `contracts/` and zod; `workflow/` imports `activities/index.ts`
     type-only, its own folder, `ops/alerts.ts` and `ops/cutover-hold.ts`; nothing imports `cli/` or `gate/` except
     tests and `gate/`; `site/` never imports `activities/`. Each rule is first run against main and must pass there.
3. Step 3 (three Sonnet runs at once): SELECT, WRITE, COHERENCE+REPAIR. Cards after 2a and 2b land.
4. Step 8 (up to three runs, disjoint from 3: `site/`, `render/`): open checks before cards: schema-dts version,
   Gmail's clip size against runs 344-353 and 378, conditional GET support per feed.

## Open: Sean's calls

None blocks 2a. Deploying 8ef4853a (the summary fix, step 0 passed) waits for Sean.

## Running TypeScript on Node 26 directly (Sean, 2026-12-05: "node runs ts now")

Stage A, no runtime change: syntax Node can strip (`erasableSyntaxOnly`, `verbatimModuleSyntax`; 7 parameter
properties rewritten, 1c412e8e) and `.ts` import specifiers with `rewriteRelativeImportExtensions` (822
specifiers, all with a `.ts` beside them; no dynamic, side-effect or mocked imports). The build still emits `dist/`.

Stage B, the runtime changes: the worker runs `node src/...ts`, and `dist/` goes. Checked consumers of `dist/`:

| Where | What | Count |
|---|---|---|
| `digest/Dockerfile` | worker `CMD`s (`dist/worker.js`, `dist/cli/migrate.js`), `npm run build` | 4 |
| seanfloyd-infra `bin/deploy-digest` | `node dist/cli/{deploy-guard,set-current,pollers,schedule}.js` in the new image | 5 |
| `Makefile`, `docker-compose.yml`, `digest/scripts/judges.sh`, `package.json` scripts | `node dist/cli/*.js` | 20 |
| promptfoo configs (`digest/gate/*.yaml`, `evals/experiments/*`) | `file://.../dist/gate/*.js` providers and asserts | 26 |
| `src/gate/control-cache.ts` | hashes three `dist/` files as the judge code's identity | 3 |
| `src/ops/broadcast-state.ts`, `bin/tests/test_worker_images.py`, recorded workflow histories | command strings | 9 |

Not affected: the site, which esbuild bundles from `src/` (it needs no `tsc`). Temporal bundles the workflow from
`.ts` in its tests already. Stage B and the infra script land together and deploy together; until Sean asks for a
deploy, both sit on main unshipped, and `bin/deploy-digest` must not run between the two commits.

## Wave 3 pre-flight (steps 5-12), checked 2026-12-05

| Assumption | How checked | Result | Unlocks |
|---|---|---|---|
| Honouring robots.txt costs little | 48 runs of full text against each host's robots.txt for `news-digest/1.0` | with tracking parameters dropped, only WSJ refuses (1 full text in 48 runs); Google News refuses `/rss/articles`, which never yielded a full text (0 of 2,609) | step 7 robots (68ff4736) |
| Production's environment passes the schema | seanfloyd-infra tofu, every variable the worker gets | only `DIGEST_RUN_AT` (11:25) among the typed ones, which tofu validates the same way | step 5 (6bacdaa0) |
| The email size check has margin | `email.html` of runs 341-378 | 341-353 sent 101-117 KB (clipped); since the 2026-11-10 fix at most 76,212 bytes | `EMAIL_SIZE` at 92,160 (752cde11) |
| Every public page is a page | routes in `site/app.ts` | `/archive` is an htmx fragment, `/privacy` redirects off the site, `/subscribe` is POST-only: not axe targets | 58d1bac0 |
| schema-dts takes IPTC's URI for digitalSourceType | typecheck | no: a closed schema.org enumeration; `TrainedAlgorithmicMediaDigitalSource` is its member | b8c928f5 |
| A resume key can be stable across resumes | `today` in every stage | `store.runDate(runId)`, the run's date, not the clock | step 8b (4b842064) |
| Old runs can be resumed after 8b | NULL key path | an output stored before the column existed is judged by validity alone, as before | same |
| Step 9 can stop writing the legacy files now | readers of `articles_N.csv` | the model inputs read the corpus (a5a226ee); grounding, judge fixtures and the stage replay read stored CSVs of old runs; contract waited for a deploy; superseded: contracted in c4e37df0 | decision 2026-12-05 |
| MJML 5 is a way off the alpha | 14 issues rendered with both | 1.5 times the bytes: past the clip in production | step 10 spike |
| React components run without a build | `node a.tsx` on node:26 | Node 26 strips types but does not transform JSX: components use `createElement` in `.ts` | step 10 spike |
| `@orpc/mcp` is usable | npm | only oRPC 2.0 betas; the official MCP SDK 1.32.2 has a web-standard transport and was already installed as the Agent SDK's peer | step 12 on the SDK (9c0769e1) |
