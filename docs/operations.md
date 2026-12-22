# Operations Reference

Command reference and environment notes for running news-digest: the TypeScript worker and site on
Temporal, the Python full-text worker, one Postgres (see `CLAUDE.md` for the map). Operating the box
(units, memory, backups, stranded runs) is in `docs/2026-09-23-temporal-cutover-runbook.md`.

Decisions live in [`docs/decisions.md`](decisions.md) and corrected mistakes in [`docs/mistakes.md`](mistakes.md) ([`docs/lessons/`](lessons/) is closed history); incident narratives live in
[`docs/postmortems/`](postmortems/). This file is the how-to.

## Deploying

```bash
mise run prod:deploy                                   # HEAD, built on this Mac
$INFRA_DIR/bin/deploy-digest <sha> --force    # inside the run window or during a run, loudly
$INFRA_DIR/bin/deploy-digest --rollback <sha> # to a version the box still holds
```

CI (`.github/workflows/ci.yml`) runs the tests and osv-scanner on every push to main and on
Dependabot's PRs; the pre-commit hook runs the same tests locally. `mise run prod:deploy`
hands HEAD to seanfloyd-infra's `bin/deploy-digest` (design: seanfloyd-infra
`docs/2026-09-25-news-digest-kamal-design.md`), which checks this checkout is clean, at that SHA and on
origin/main, and runs osv-scanner on its lockfiles; builds the three images here with Kamal and pushes them to the box's
registry; refuses while a `DigestWorkflow` runs and when the schedule's next run is due within 25 min (the guard runs in
the live worker); dumps Postgres on the box only when `digest/db/migrations` differs from the running
version; then deploys the Python worker, the worker and the site in turn. The worker applies the product schema's dbmate migrations as it starts and is healthy
only once it polls, so a failed migration fails the deploy with the old worker still running; its build
is then made the current Temporal version, and one that never becomes current is rolled back.
Migrations only add (a rollback runs old code on the new schema).

Kamal keeps the running container and the two before it per service, so a rollback to any of those
needs no registry. Container logs: `kamal app logs -c config/deploy/digest-worker.yml` in seanfloyd-infra.

## Database

The product database is `digest` in the box's Postgres (`news-digest-temporal-postgres`). Its schema
is dbmate migrations in `digest/db/migrations`, named `YYYYMMDDHHMMSS_description.sql`; the worker
applies them at start (`node src/cli/migrate.ts`), and `mise run db:schema-types` regenerates
`digest/src/store/schema.gen.ts` from them (CI fails while it is stale).

### Reading production

`bin/ops` runs the query on the box and prints JSON -- nothing is copied, nothing
is stale:

```bash
bin/ops run|usage|health|artifacts [ID]   # ID defaults to the latest run
bin/ops artifact ID NAME                  # one archived artifact to stdout
bin/ops journal [--service worker|python|site] [--since 4d] [--lines 200] [--grep 'ERROR|WARN']
                                          # the running container only; older logs in PostHog Logs
bin/ops <any> --print-command             # show what would run, run nothing
```

Read-only twice over: psql logs in as `digest_ro` (SELECT only: the role in `digest/db/ops/digest_ro.sql`, its
reads in the migration `20260925120000_digest_ro_grants.sql`) in a
read-only session; `digest/src/ops/ops-payloads.test.ts` shows each refusing a write without the
other. `docs/2026-09-03-ops-access-review.md` records why this is a CLI over SSH and not a
Tailscale-only route on the site.

Clone only when you need the whole database offline -- analysis across many runs, or a dev stack on
real data. `bin/db-clone` restores the newest verified `digest.pg.dump` backup (so it is **stale**
until the next daily copy; `--live` takes a `pg_dump` as `digest_ro` over the wire) into
the local Postgres clone (`digest_clone` in the dev stack's `digest-pg`; `DIGEST_CLONE_URL` and
`DIGEST_CLONE_NETWORK` point it elsewhere), building it as `digest_clone_new` and renaming it over
the old one only once it verifies. `bin/usage`, `bin/trace` and `bin/analytics` read the clone
through `bin/psql`, read-only; `bin/psql` alone opens it.

The last SQLite database (`digest.db`, the Python pipeline's, frozen at the cut-over) is in
`~/Backups/news-digest-python-era/`; its importer is in git history (`bin/import-legacy`, deleted
after the cut-over).

## The dev stack (pipeline, site, mail)

One compose project, `docker-compose.yml`, driven by `mise` tasks (`mise tasks` lists them): Temporal and the worker, the TypeScript
site, and `resend-fake`, over one product database (`digest` in `digest-pg`, on a volume). The worker
writes it as `postgres`; the site reads it as `digest_ro` and runs no migrations, as on the box. Tests
and harnesses use `ci-pg`, a scratch server whose data is on tmpfs; a band copies `digest` with
`CREATE DATABASE ... TEMPLATE`.

```bash
mise run dev:import                   # a copy of the prod clone (mise run db:clone first) becomes `digest`; starts the stack
mise run dev:up                       # start or rebuild the stack; keeps its data
mise run digest:start                 # today's run (UTC): sends at once if its pre-send checks pass, else holds 15 min
mise run digest:start -- --force    # today again: a new revision of the issue on the site, never a second send
mise run digest:start --date 2026-09-18 -- --resume 300 # resume a run; only a resume may name another day
mise run digest:approve               # or digest:reject, while a flagged run holds (--date defaults to today; a resume's is its date); unsignalled, it sends after 15 min
mise run dev:mail-clear               # empty resend-fake: caught mail and the dev audience
mise run dev:urls                     # where each part answers
mise run dev:down                     # stop; keeps the volumes
```

A run's issue is dated the UTC day it starts (`runs.started_at`), whatever `DATE` says: `DATE` only
names the workflow (`digest-DATE`, which approve and reject signal). So `mise run digest:start` refuses a day
other than today unless it is a `--resume`, and the one-run-per-day guard asks about the day the run
will be dated. A resume must name its day, so it never takes today's workflow id. To rehearse another day's news, import a clone taken that day; to run today again, use
`--force`. The production schedule passes no date and is unchanged.

### Tracing and query stats

```bash
mise run dev:trace   # the dev stack with the site and worker under OpenTelemetry, plus Jaeger; plain dev:up is untouched
```

Jaeger: `http://127.0.0.1:16686` (`JAEGER_UI_PORT`); services `digest-site` and `digest-worker`, one span per HTTP request and per Postgres query.
`dev:trace` is `docker-compose.trace.yml` over `docker-compose.yml`: the `dev` image, `src/` run with
`--import @opentelemetry/auto-instrumentations-node/register`, and `pg_stat_statements` in `digest-pg`. Run `dev:trace`
again after `dev:import`, which recreates `digest-pg` without it. Top statements:

```bash
$COMPOSE exec digest-pg psql -U postgres -d digest -c "SELECT calls, round(total_exec_time) ms, query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20"
```

Where it answers (OrbStack domains, `<project>` being the compose project, `news-digest` in the main
checkout):

- site: `http://digest-site.<project>.orb.local:8080`, and `https://digest-site.<project>.orb.local`,
  which is how mailed links (confirm, view in browser) spell it: `DIGEST_DOMAIN` is that host
  (`DEV_SITE_DOMAIN` overrides it). Also `http://127.0.0.1:8080`.
- resend-fake: `http://resend-fake.<project>.orb.local:8025`, every email and broadcast caught, with
  `/api/messages` as JSON. Its contacts (the dev audience) and caught mail are kept on the
  `resend-fake-data` volume, so a restart, `mise run dev:up` or `mise run dev:import` keeps them (`mise run dev:import`
  does not restart it at all); `mise run dev:mail-clear` empties them.
- Temporal UI: `http://temporal.<project>.orb.local:8233`, also `127.0.0.1:8233`.

**Mail never leaves the machine.** Every dev service gets `RESEND_BASE_URL=http://resend-fake:8025`
and a dummy key, and the Resend client (worker and site) refuses real Resend unless
`RESEND_LIVE=true`, and refuses `RESEND_LIVE=true` beside a `RESEND_BASE_URL`
(`digest/src/resend/destination.ts`). The worker's startup line names a refused destination; the site
refuses to start. Production sets `RESEND_LIVE=true` and no base URL. Broadcasting is on in dev
(`BROADCAST_ENABLED`, default `true`), so a dev run goes through the pre-send checks, the hold and its
notification when one fails, the approve or reject, and the broadcast, all into the fake. To hold a
clean run too, as the first days after the cut-over do, start the worker with
`HOLD_ALWAYS_THROUGH=$(date -u +%F) mise run dev:up`; unset, it is off. Subscribe and confirm on the dev site land
there too, and a confirmed reader is a recipient of the next dev broadcast. No maintained Resend
fake covers broadcasts and segments (resend-box fakes `POST /emails` only), so `resend-fake` is ours
(`digest/src/devmail/fake.ts`), held to the SDK calls the code makes by its tests.

Several projects at once (worktrees): give each its own name and host ports, e.g.
`COMPOSE="docker compose -p mine"` with `DIGEST_SITE_PORT`, `TEMPORAL_PORT`, `TEMPORAL_UI_PORT`,
`DIGEST_PG_PORT` and `RESEND_FAKE_PORT` exported in the shell (`mise run eval:band` reads the ports from the
shell, not `.env`). The OrbStack names follow the project. `mise run eval:band` recreates the worker on the
band's copy with broadcasting off, so do not run it while a dev run is in flight.

To compare one stage across models, efforts or prompts without rerunning the pipeline, `mise run eval:replay --config ...` replays it from a stored run's own artifacts through promptfoo (`digest/gate/replay.yaml`
is the template): each provider is a variant, each test a run, each call a scratch copy of
`digest_clone`, and `replay-assert.ts` scores the replay against the run's own artifact and holds it to
the experiment's rule (`vars.rule`, written before the run). A SELECT replay with `from: cluster` reclusters the stored articles first, and with `from: prepare` reruns prepare from the run's `articles` table too, for a change upstream of SELECT; `node src/cli/refetch-summaries.ts <run>` on a copy of the clone restores summaries the old 500-character fetch cut, from the live feeds. `mise run eval:band` answers whether the issue
changed, `mise run eval:replay` which stage changed it
(docs/lessons/best-practices/a-change-upstream-of-select-is-an-editorial-change.md).

## Environment notes

- Claude Code intentionally has no temperature/determinism setting
  ([claude-code#3370](https://github.com/anthropics/claude-code/issues/3370)).
  Use the API directly if a pipeline needs determinism.
