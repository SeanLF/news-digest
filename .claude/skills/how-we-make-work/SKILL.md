---
name: how-we-make-work
description: Use before splitting a plan into runs, writing a run brief for a subagent, choosing Haiku, Sonnet or Opus for a run, landing a run's branch, or starting a wave of parallel runs on news-digest. The pre-flight, the seven steps, task cards, lanes and conflict zones, the boy scout rule.
---

# How we make work

Work comes from a plan's step table (now `docs/2026-12-05-corpus-and-stage-contracts.md`, "Plan") and from
`.claude/tasks/todo.md`. A decision goes in `docs/decisions.md`, a corrected mistake in `docs/mistakes.md`;
`docs/lessons/` is closed. Adapted from Third Cut's skill of the same name (2026-12-05): no GitHub issues or project board, no
worktrunk hooks; the pre-commit hook (`bin/ci --staged` and the review gate) is the gate.

The lead (Opus, in the main session) decides; a run executes. A run never meets a decision: if it does, the
pre-flight missed it.

## 0. Pre-flight, before a wave goes out

The lead does this for every run in the wave, and a card is written only from what it finds.

- **Assumptions.** List what each run rests on, check each one against the code or the data, and write down the
  command and what it showed. An unchecked assumption is not written on a card. The usual ones here:
  - the stage input a refactor must keep is byte-identical across two captures (dates, temp paths, map order);
  - no activity's arguments or return type change (a running or parked run replays them), and the workflow imports
    none of the helpers a run moves (`digest/src/workflow` is replayed by Temporal);
  - the runs in a wave touch disjoint files (list them per run, compare);
  - every reader of a file, artifact or column a run removes is known (site, `bin/ops`, evals, fixtures, prod logs);
  - every importer of every name a run moves is on the card: grep each name, not a sample (2a missed
    `ResolutionDoc` in `attribute.ts`);
  - no test reads source as text in the shape a run changes: `git grep 'readFileSync(new URL(".*\.ts"'` lists
    them (A2 missed `control-cache.test.ts`, which parsed import specifiers);
  - no code tests its own file name or extension at run time (`argv[1]`, `import.meta.url` endings): a run that
    renames or re-extensions files breaks them silently (stage B: the worker would have exited 0 without polling);
  - a change that looks like a refactor reaches no model's input (else it is a behaviour change, step 6).
- **Decisions.** Names, file locations, mappings, what an error does, what done means: decided and written on the
  card. A decision only Sean can make (editorial, cost, anything reader-facing) waits for his yes before the wave.
- **Tools.** The lead adds every dependency with the Mac's own npm in `digest/` (mise's Node 26:
  `npm install -D -E <pkg> --before=<three days ago>`), never a hand edit of `package.json` or the lock, and reads the
  lock diff. Never npm in a container with `digest/` mounted: it writes Linux binaries into the Mac's `node_modules`
  (2026-12-05). After a lock change, rebuild the CI image (`docker compose build ci-ts`) before trusting a red test.
  The lead tries each new tool once on this repo before a card names it.
- **Guardrails.** Every rule a run must keep is a check that fails, not prose on the card: oxlint, the comment
  lint, dependency-cruiser's layer rules, a test. A convention the run would otherwise have to judge (where a file
  goes, how a stage is shaped, what a name looks like) becomes a check in pre-flight, or the card names it with an
  exemplar. A run's repeated mistake becomes a check in the same change (`docs/mistakes.md`).
- **Idiom.** Each card names one exemplar file already written the way the new code should be ("shape it like
  `digest/src/activities/cited.ts` and its test"). The lead picks the exemplar and checks it is still current; a
  run does not survey the repo for style.
- **Oracle.** Each card's check exists and fails today where it should (a snapshot test, a failing test, a grep that
  must come back empty). No oracle, no delegation: the lead does that run.

## 1. Problem

- Whose pain: Sean reading the issue, a subscriber, Sean operating the box, or a reader's own agent?
- Is it a toy? Say so.
- What does doing nothing cost?

## 2. Prior art

- What do the IPTC, schema.org, the Trust Project, Semafor, Particle, Ground News do? Which standard already exists?
- Which maintained library covers it? Use it as its docs say; replacing one with our own code needs Sean's yes.
- Probe each documented claim before building on it (Context7, the tool's `--help`, one real call).

## 3. What we must build

- Only the part no library covers. Name it. Generated beats written (schema types, row types, JSON Schema).
- Boy scout rule: every file a run edits is left cleaner than it was found; a bigger cleanup becomes a plan step.
- A rewrite lists every behaviour of what it replaces (read the old code and its tests) and keeps each one or names
  it as dropped.
- No comments in `digest/src`, `digest/templates` or `design/`: a rule goes in a test, type or schema.

## 4. Product

- Which proven pattern fits? Pre-mortem: six months on we removed it. Why?
- A reader-facing change is shown: a screenshot of the rendered issue or page, read before claiming done.

## 5. Size and impact

- One run = one card, one branch, one worktree, one agent, one commit series the lead lands.
- One layer per run: domain (`contracts/`), one stage's activity, the store, the site, render, the workflow.
- Refactor and behaviour change are never in one run. A few lines are done by the lead inline, not briefed out.
- What it blocks and what blocks it; the waves follow from that.

## 6. Verification

- Refactor: the stage inputs stay byte-identical to the run-378 snapshots, and CI passes.
- Behaviour change upstream of SELECT (fetch, prepare, cluster, recap, tags): `mise run eval:replay` against a control,
  five reps an arm, rule written before the run (`evals/experiments/`). The lead runs every replay and quotes its
  cost first; a run never makes a model call.
- A test that fails without the change. Tests instant (`--project unit`); `*.temporal.test.ts` only pre-push.
- While building, a run tests only what it touched with one vitest worker
  (`npx vitest related --run --project unit <files>`), inside Docker as `bin/ci` does.
- A run stops only processes it started, by PID or its worktree path; never `git stash`, never `docker compose
  down` on the dev stack, never a deploy.

## 7. Ship

- The lead reviews each run's diff once, with a different model as the adversarial reviewer, then commits on main
  one run at a time and removes the worktree (`git worktree remove`, then prune its Docker project).
- What a run reports is "the agent reports" until the lead re-checks it.
- A finding becomes a plan step or a todo, not a new agent. A failed check means report and wait.
- Deploy only when Sean asks; end with "ready to deploy: <sha>".

## Task cards

A card is the whole brief; the run has nothing else.

```
Goal: <one sentence>
Facts (checked in pre-flight): <assumption — how checked — result>
Decided: <names, paths, mappings, error behaviour>
Shape it like: <exemplar file and its test>
Guardrails that will fail you: <the checks, by command>
Files you may touch: <list>          Files you may not: everything else
Check, until it passes: <exact command>
Done: the check passes, the diff is under <N> lines, one commit, message <shape>
Stop and ask if: anything above is wrong or missing. Do not choose; report the question.
Never: edit package.json or the lock, add comments in src, call a model, deploy, touch the dev stack.
```

## Models

- Haiku: mechanical runs whose check is a grep or a passing suite: deletions, generated code, renames, moving a
  function whose callers the card lists.
- Sonnet: reading and restructuring against a card: a stage split into view, check and render; tests the card
  specifies; a mapper the card's table defines.
- Opus (the lead): pre-flight, cards, review, replays, landing, and any run without an oracle.

## Lanes and conflict zones

At most three runs at once, on disjoint files, each in `.claude/worktrees/<step>`, made by the lead with
`git worktree add .claude/worktrees/<step> -b <step> main` and named on the card. Not the Agent tool's own worktree
isolation: it is removed when a run stops with no change (a question), and the resumed run has nowhere to work.
A run checks from its worktree with the main checkout's compose file and its own `src` mounted (the card gives the
command), so it needs no `.env`. One run at a time in each of these:

| Shared thing | Why |
|---|---|
| `digest/src/workflow/**` | Temporal replays it; a command change needs a patch |
| `digest/src/contracts/**` | every stage reads them |
| `digest/agents/*.md` | a prompt change is a behaviour change |
| `digest/db/migrations/**`, `digest/src/store/schema.gen.ts` | one schema at a time |
| `digest/src/activities/real.ts` | where every activity is wired |
| `digest/package.json`, the lock, `bin/ci`, `lefthook.yml`, `digest/.oxlintrc.json`, `digest/.oxfmtrc.json` | lead only |
| `CLAUDE.md`, `docs/decisions.md`, `docs/mistakes.md`, the plan doc, this skill | lead only |
