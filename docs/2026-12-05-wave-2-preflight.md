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
