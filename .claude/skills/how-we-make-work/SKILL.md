---
name: how-we-make-work
description: Use with delegating-runs before splitting a plan into runs, writing a run brief for a subagent, landing a run's branch, or starting a wave of parallel runs on news-digest. This repo's work sources, pre-flight checks, layers, verification, landing and conflict zones.
---

# How we make work on news-digest

Load `delegating-runs` first: it holds the process. This skill adds what is news-digest's own.

## Where work lives

A plan's step table (now `docs/2026-12-05-corpus-and-stage-contracts.md`, "Plan") and `.claude/tasks/todo.md`. A
decision goes in `docs/decisions.md`, a corrected mistake in `docs/mistakes.md`; `docs/lessons/` is closed. No GitHub
issues, project board or worktrunk hooks; the pre-commit hook (`bin/ci --staged` and the review gate) is the gate.

## Pre-flight facts that bite here

- The stage input a refactor must keep is byte-identical across two captures (dates, temp paths, map order).
- No activity's arguments or return type change (a running or parked run replays them), and the workflow imports none
  of the helpers a run moves (`digest/src/workflow` is replayed by Temporal).
- Every reader of a removed file, artifact or column is known: site, `bin/ops`, evals, fixtures, prod logs.
- Every importer of a moved name: 2a missed `ResolutionDoc` in `attribute.ts`.
- No test reads source as text in the shape a run changes: `git grep 'readFileSync(new URL(".*\.ts"'` lists them (A2
  missed `control-cache.test.ts`, which parsed import specifiers).
- No code tests its own file name or extension at run time (`argv[1]`, `import.meta.url` endings): a run that renames
  or re-extensions files breaks them silently (stage B: the worker would have exited 0 without polling).
- A change that looks like a refactor reaches no model's input; else it is a behaviour change.
- Sean's calls here: editorial, cost, anything reader-facing.

## Tools and guardrails

- The lead adds every dependency with the Mac's own npm in `digest/` (mise's Node 26:
  `npm install -D -E <pkg> --before=<three days ago>`), never a hand edit of `package.json` or the lock, and reads the
  lock diff. Never npm in a container with `digest/` mounted: it writes Linux binaries into the Mac's `node_modules`
  (2026-12-05). After a lock change, rebuild the CI image (`docker compose build ci-ts`) before trusting a red test.
- Checks a card can name: oxlint, the comment lint, dependency-cruiser's layer rules, a test.
- Exemplar shape: "shape it like `digest/src/activities/cited.ts` and its test".

## Frame and prior art

- Whose pain: Sean reading the issue, a subscriber, Sean operating the box, or a reader's own agent?
- Prior art: IPTC, schema.org, the Trust Project, Semafor, Particle, Ground News. Probe with Context7, the tool's
  `--help`, one real call.

## Build rules

- Generated beats written (schema types, row types, JSON Schema).
- A bigger cleanup becomes a plan step.
- No comments in `digest/src`, `digest/templates` or `design/`: a rule goes in a test, type or schema.
- A reader-facing change is shown with a screenshot of the rendered issue or page, read before claiming done.

## Layers

Domain (`contracts/`), one stage's activity, the store, the site, render, the workflow. Waves follow from what blocks
what.

## Verification

- Refactor: the stage inputs stay byte-identical to the run-378 snapshots, and CI passes.
- Behaviour change upstream of SELECT (fetch, prepare, cluster, recap, tags): `mise run eval:replay` against a
  control, five reps an arm, rule written before the run (`evals/experiments/`). The lead runs every replay and quotes
  its cost first; a run never makes a model call.
- Tests instant (`--project unit`); `*.temporal.test.ts` only pre-push.
- While building, a run tests only what it touched with one vitest worker
  (`npx vitest related --run --project unit <files>`), inside Docker as `bin/ci` does.
- Never `docker compose down` on the dev stack, never a deploy.

## Ship

- The lead reviews each run's diff once, with a different model as the adversarial reviewer, then commits on main one
  run at a time and removes the worktree (`git worktree remove`, then prune its Docker project).
- A finding becomes a plan step or a todo. A failed check means report and wait.
- Deploy only when Sean asks; end with "ready to deploy: <sha>".

## Cards

The card's Done adds "the diff is under <N> lines". Its Never adds: add comments in src, call a model, touch the dev
stack.

## Worktrees and conflict zones

Each run works in `.claude/worktrees/<step>`, made with `git worktree add .claude/worktrees/<step> -b <step> main`. A
run checks from its worktree with the main checkout's compose file and its own `src` mounted (the card gives the
command), so it needs no `.env`.

| Shared thing | Why |
|---|---|
| `digest/src/workflow/**` | Temporal replays it; a command change needs a patch |
| `digest/src/contracts/**` | every stage reads them |
| `digest/agents/*.md` | a prompt change is a behaviour change |
| `digest/db/migrations/**`, `digest/src/store/schema.gen.ts` | one schema at a time |
| `digest/src/activities/real.ts` | where every activity is wired |
| `digest/package.json`, the lock, `bin/ci`, `lefthook.yml`, `digest/.oxlintrc.json`, `digest/.oxfmtrc.json` | lead only |
| `CLAUDE.md`, `docs/decisions.md`, `docs/mistakes.md`, the plan doc, this skill | lead only |
