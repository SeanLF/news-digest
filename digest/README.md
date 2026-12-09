# digest

The pipeline and the site, TypeScript on Temporal, in production since 2026-09-25 (spec:
`docs/2026-09-21-four-systems-rewrite-design.md`, as amended by
`docs/2026-09-24-web-tier-and-ops-decisions.md`).
Node 26, Postgres through node-postgres (schema: `db/migrations`, applied by dbmate; tests on in-process PGlite),
the Agent SDK for model stages, Temporal for sequencing, signals and the run budget.

## Layout

- `src/contracts` — the frozen contracts (spec §1) as zod: article ids, selections, coherence verdicts.
- `src/store` — the artifact store: a pointer is `(run, name, sha256)`; `put` conflicts, never replaces.
- `src/runner` — one model stage over the Agent SDK: tools scoped to Read and Grep, result as the final message.
- `src/workflow` — `DigestWorkflow`, the three signals, identity per day, one 4 h budget, the 15 min hold of a run that fails a pre-send check.
- `src/activities` — every stage with I/O; `real.ts` wires them for the worker.
- `src/cli` — `start` (one workflow, waits for the result), `schedule` (create or update the daily schedule, at `DIGEST_RUN_AT`).

## Commands

```
cd digest && pnpm install && pnpm test && pnpm run typecheck && pnpm run lint   # bin/ci runs these in the ci-ts container
mise run dev:up                            # the dev stack: Temporal (UI :8233) + the worker, the site, resend-fake, digest-pg
mise run digest:start                      # start today's DigestWorkflow (UTC); it sends at once, or holds 15 min if a pre-send check fails
mise run digest:approve                    # or digest:reject, during a hold; the send lands in resend-fake, never Resend
mise run digest:retry                      # or digest:abort, for a run parked at select or coherence (--workflow <id>)
mise run digest:schedule                   # create or update the daily schedule
mise run dev:down                          # stop; keeps the volumes (docs/operations.md, "The dev stack")
bash scripts/check-api-names.sh        # every library name used is declared in the installed types
```

## Live smoke of the runner (one Haiku call)

```
docker compose run --rm --build --no-deps digest-worker node src/cli/smoke-stage.ts
```
