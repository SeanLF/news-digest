---
name: how-we-make-work
description: Use with delegating-runs before you split a plan into runs, write a run brief, land a run, or start a wave of parallel runs on news-digest. This repo's pre-flight traps, checks and conflict zones.
---

# news-digest

Load `delegating-runs` first.

- **Tracker:** the plan's step table (`docs/2026-12-05-corpus-and-stage-contracts.md`) and `.claude/tasks/todo.md`. Decisions: `docs/decisions.md`. Mistakes: `docs/mistakes.md`.
- **Gate:** the pre-commit hook (`bin/ci --staged` and the review gate). No issues, no `wt`.
- **Users:** Sean as reader, a subscriber, Sean as operator, a reader's agent.
- **Prior art:** IPTC, schema.org, the Trust Project, Semafor, Particle, Ground News.
- **Sean decides:** editorial changes, cost, reader-facing changes.
- **Build:** generate types and schemas; do not write them. No comments in `digest/src`, `digest/templates` or `design/`.
- **Layers:** contracts, one stage's activity, store, site, render, workflow.

## Pre-flight traps

- A refactor keeps stage input byte-identical across two captures. If it changes model input, it is a behaviour change.
- Do not change activity arguments or return types: parked runs replay them.
- The workflow must not import helpers a run moves. Temporal replays `digest/src/workflow`.
- Readers of a removed file or column: site, `bin/ops`, evals, fixtures, prod logs.
- Find tests that read source as text: `git grep 'readFileSync(new URL(".*\.ts"'`.
- Find code that checks its own file name (`argv[1]`, `import.meta.url`). A rename breaks it silently.
- The lead adds dependencies with the Mac's pnpm in `digest/`, `evals/` or `web-check/`: `pnpm add [-D] <pkg>`. Never run pnpm in a container that mounts `digest/`.
- After a lock change, run `docker compose build ci-ts`.
- Exemplar: `digest/src/activities/cited.ts` and its test.

## Checks

- Refactor: stage inputs match the run-378 snapshots, and CI passes.
- Behaviour change before SELECT: `mise run eval:replay` against a control, five reps per arm, rule written first. Only the lead runs replays and quotes the cost first.
- While you build: `pnpm exec vitest related --run --project unit <files>` in Docker. `*.temporal.test.ts` runs only pre-push.
- Never `docker compose down` the dev stack. Never deploy.

## Landing

- Worktree: `git worktree add .claude/worktrees/<step> -b <step> main`.
- The lead reviews each diff with a second model, commits on main one run at a time, then removes the worktree and its Docker project.
- Cards add: "diff under <N> lines"; never comment in src, call a model, or touch the dev stack.
- Deploy only when Sean asks. End with "ready to deploy: <sha>".

## Conflict zones

| One run at a time | Why |
|---|---|
| `digest/src/workflow/**` | Temporal replays it |
| `digest/src/contracts/**` | all stages read them |
| `digest/agents/*.md` | prompt change is behaviour change |
| `digest/db/migrations/**`, `schema.gen.ts` | one schema at a time |
| `digest/src/activities/real.ts` | all activities wire here |
| `package.json`, lock, `bin/ci`, `lefthook.yml`, oxlint and oxfmt config | lead only |
| `CLAUDE.md`, `docs/decisions.md`, `docs/mistakes.md`, the plan, this skill | lead only |
