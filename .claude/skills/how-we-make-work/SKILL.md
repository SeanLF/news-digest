---
name: how-we-make-work
description: Use with delegating-runs before splitting a plan into runs, writing a run brief for a subagent, landing a run's branch, or starting a wave of parallel runs on news-digest. This repo's pre-flight traps, layers, verification, landing and conflict zones.
---

# news-digest

Load `delegating-runs` first. This adds only what is news-digest's.

- **Tracker:** a plan's step table (now `docs/2026-12-05-corpus-and-stage-contracts.md`, "Plan") and `.claude/tasks/todo.md`. Decisions in `docs/decisions.md`, mistakes in `docs/mistakes.md`; `docs/lessons/` is closed. No issues, no `wt`: the pre-commit hook (`bin/ci --staged` and the review gate) is the gate.
- **Whose pain:** Sean reading the issue, a subscriber, Sean operating the box, a reader's own agent.
- **Prior art:** IPTC, schema.org, the Trust Project, Semafor, Particle, Ground News.
- **Sean's calls:** editorial, cost, anything reader-facing.
- **Build:** generated beats written (schema types, row types, JSON Schema). No comments in `digest/src`, `digest/templates` or `design/`. A bigger cleanup becomes a plan step. Reader-facing changes are shown with a screenshot of the rendered issue or page.
- **Layers:** domain (`contracts/`), one stage's activity, the store, the site, render, the workflow.

## Pre-flight traps

- A refactor keeps the stage input byte-identical across two captures (dates, temp paths, map order) and reaches no model's input; else it is a behaviour change.
- No activity's arguments or return type change (parked runs replay them); the workflow imports none of the helpers a run moves (Temporal replays `digest/src/workflow`).
- Readers of a removed file, artifact or column: site, `bin/ops`, evals, fixtures, prod logs.
- Tests that read source as text: `git grep 'readFileSync(new URL(".*\.ts"'` (A2 missed `control-cache.test.ts`).
- Code that tests its own file name or extension (`argv[1]`, `import.meta.url`): a rename breaks it silently.
- Dependencies: the lead adds them with the Mac's npm in `digest/` (`npm install -D -E <pkg> --before=<three days ago>`) and reads the lock diff. Never npm in a container with `digest/` mounted (Linux binaries land in the Mac's `node_modules`). After a lock change, `docker compose build ci-ts` before trusting a red test.
- Checks a card can name: oxlint, the comment lint, dependency-cruiser's layer rules, a test. Exemplar: `digest/src/activities/cited.ts` and its test.

## Verification

- Refactor: stage inputs byte-identical to the run-378 snapshots, and CI passes.
- Behaviour change upstream of SELECT (fetch, prepare, cluster, recap, tags): `mise run eval:replay` against a control, five reps an arm, rule written first (`evals/experiments/`). The lead runs every replay and quotes its cost first; a run never calls a model.
- While building: `npx vitest related --run --project unit <files>` with one worker, inside Docker as `bin/ci` does. `*.temporal.test.ts` only pre-push.
- Never `docker compose down` on the dev stack, never a deploy.

## Landing

- Worktrees: `git worktree add .claude/worktrees/<step> -b <step> main`. A run checks with the main checkout's compose file and its own `src` mounted (the card gives the command), so it needs no `.env`.
- The lead reviews each diff once with a different model as adversarial reviewer, commits on main one run at a time, removes the worktree and prunes its Docker project.
- Cards add to Done "the diff is under <N> lines" and to Never "add comments in src, call a model, touch the dev stack".
- Deploy only when Sean asks; end with "ready to deploy: <sha>".

## Conflict zones

| Shared thing | Why |
|---|---|
| `digest/src/workflow/**` | Temporal replays it; a command change needs a patch |
| `digest/src/contracts/**` | every stage reads them |
| `digest/agents/*.md` | a prompt change is a behaviour change |
| `digest/db/migrations/**`, `digest/src/store/schema.gen.ts` | one schema at a time |
| `digest/src/activities/real.ts` | where every activity is wired |
| `digest/package.json`, the lock, `bin/ci`, `lefthook.yml`, `digest/.oxlintrc.json`, `digest/.oxfmtrc.json` | lead only |
| `CLAUDE.md`, `docs/decisions.md`, `docs/mistakes.md`, the plan doc, this skill | lead only |
