# Claude Instructions

## Project

Automated news digest: RSS feeds → Claude curation → HTML email via Resend, and a web archive.
TypeScript on Temporal since the cut-over of 2026-09-25; the Python pipeline (`newsroom/`) and the Rust
web server (`circulation/`) are deleted (the last tree with both is `ce74307b`).

Where things were decided: `docs/decisions.md` (dated entries since 2026-12-01; a later entry wins),
`docs/2026-09-24-web-tier-and-ops-decisions.md` (the decision record before it, which wins over the spec it supersedes), `docs/2026-09-21-four-systems-rewrite-design.md` (the
spec), `docs/2026-09-23-temporal-cutover-runbook.md` (operating the Temporal side on the box),
`docs/2026-09-23-data-model-design.md` (the Postgres schema).

**Architecture** (one box, one Postgres; infra in seanfloyd-infra `tofu/news-digest-temporal.tf`):
- `digest/` — the TypeScript worker (`DigestWorkflow` and its activities) and the site (Hono), one
  Dockerfile with `worker`, `site` and `dev` targets. Node 26 runs `src/*.ts` directly in development, tests
  and CLIs (tsc only typechecks); production's site and worker run esbuild bundles (`bundle:site`, `bundle:worker`,
  which inlines dev dependencies such as react-email), pnpm.
- `digest/python/` — the Python worker: full-text extraction (trafilatura) only, on the `python` task
  queue. A run goes on without full text if it is down.
- Postgres database `digest` — the worker writes it; the site and `bin/ops` read it as `digest_ro`.

**A run** (`digest/src/workflow/digest.workflow.ts`, daily at `DIGEST_RUN_AT`, seanfloyd-infra's `news_digest_run_at`): fetch → prepare
(dedup, opaque article ids) → weekly recap → recap and cluster (extract, then a deterministic join) →
select → full text (Python) → write, one call per story → preheader → coherence → repair → assemble →
threads and Google News link decoding → render (web, and the email on React Email) → pre-send checks (a failure holds
the run 15 min for approve or reject) → broadcast → record.

Claude never sees URLs: the model works on article ids (`A1`, `A2`, ...) and the workflow resolves
them to URL, source and bias afterwards. Stage prompts are `digest/agents/*.md`.

## Commands

`mise tasks` lists them all (`mise tasks --json` has their tags: `spend` calls a model, `prod` touches
production, `dev` needs the dev stack); `mise run <task> --help` shows a task's flags. Tasks are in
`mise.toml` and `mise-tasks/`.
- **CI**: `mise run ci` (`bin/ci`: the TypeScript, Python worker and `bin/` scripts suites, each in its
  container, in parallel); the pre-commit hook runs `bin/ci --staged`.
- **Dev stack**: `mise run dev:up` / `dev:down` / `dev:urls`; `mise run db:clone` then `mise run dev:import` loads prod;
  `mise run digest:start` runs today; `mise run digest:approve` / `digest:reject` during a hold, `mise run digest:retry` / `digest:abort` for a parked run. Mail goes
  to resend-fake, never Resend (`docs/operations.md`, "The dev stack").
- **Evals** (model calls, promptfoo in the worker image): `mise run eval:band`, `eval:judges`, `eval:planted`,
  `eval:replay`, `eval:fulltext-fork`.
- **Schema**: migrations are dbmate files in `digest/db/migrations`, applied by the worker at start
  (`node src/cli/migrate.ts`); after one, `mise run db:schema-types` regenerates the row types.
- **Deploy**: `mise run prod:deploy` runs seanfloyd-infra's `bin/deploy-digest` on HEAD (Touch ID and a confirm
  first; `INFRA_DIR` defaults to `../seanfloyd-infra`), which Kamal-deploys the
  images it builds on the Mac (osv-scanner first; refuses during a run and when the
  schedule's next run is due within 25 min); `mise run prod:rollback <sha>` rolls back.
- **Production reads**: `bin/ops run|usage|health|artifacts|journal` (read-only, over SSH);
  `mise run db:clone` then `bin/psql`, `mise run prod:usage`, `mise run prod:analytics`.
- **Server**: `mise run prod:ssh`.

## Key paths

- `digest/src/workflow/` — the workflow, its signals and policies (Temporal replays this code).
- `digest/src/activities/` — every stage with I/O; `real.ts` wires them for the worker.
- `digest/src/runner/` — one model stage over the Claude Agent SDK.
- `digest/src/store/` — Postgres access; `schema.gen.ts` is generated.
- `digest/src/site/` — the web tier; `digest/src/render/` — web and email rendering.
- `digest/catalogue/sources.json` — the feed catalogue (served at `/sources`, read by fetch).
- `digest/templates/` — the issue's web template and `digest.css`; `design/tokens.css` — design tokens.
- `digest/db/ops/` — `bin/ops`'s payloads and `digest_ro.sql`, the read-only role for the dev stack and
  tests (on the box seanfloyd-infra's `pg-roles` creates it); its reads are the migration
  `20260925120000_digest_ro_grants.sql`, which grants only where the role exists, so create it first.
- `bin/` — operator scripts, tested in `bin/tests` (ci-scripts).

## Layering

Workflow code (`digest/src/workflow`) imports activity types and pure helpers only: Temporal replays it,
so anything with I/O or a clock belongs in an activity. A change to a workflow's command sequence needs
a patch or a new worker build (`digest/src/deployment.ts`, the runbook's "Stranded runs").

## Working Docs

- `docs/lessons/` — closed 2026-12-05: read-only history that code and docs still cite. A new lesson is a
  `docs/decisions.md` entry (what we now do) or a `docs/mistakes.md` row (what went wrong).
- `docs/decisions.md` — a decision no test can express is a dated, append-only entry here; a changed
  decision is a new entry that supersedes the old one.
- `docs/mistakes.md` — every agent mistake the user or a reviewer corrects is a row here; its second
  occurrence becomes a check in `bin/ci` or a hook, in the same change.
- `docs/operations.md` — command reference and environment notes.
- `docs/postmortems/` — incident narratives.
- `docs/` (dated files) — the decision docs live files cite; history, stale by default. Older design
  docs, eval evidence and handoffs are at the `docs-archive-2026-11-04` tag (`git show <tag>:docs/...`).
- `evals/fixtures/` — the inputs `mise run eval:judges` and `mise run eval:planted` read.

## Persistent TODO

Check `.claude/tasks/todo.md` for tasks that persist across sessions (not tracked by git).

## Don't

- Don't skip article files
- Don't skip deduplication
- Don't hardcode paths or emails
- Don't fabricate details not in the RSS summary or fetched article text
- Don't write comments in `digest/src`, `digest/templates` or `design/` (`pnpm run lint` fails on them): a rule
  goes in a test, type or schema, a test's reason in its name, and history in git. Directives and
  generated banners are the exception. Prompts (`digest/agents/*.md`) are not code.
