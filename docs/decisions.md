# Decisions

Dated, append-only. A changed decision is a new entry that supersedes the old one. Decisions from before
this file are in `docs/2026-09-24-web-tier-and-ops-decisions.md` and the other dated docs.

- 2026-10-27: Dependencies move to their newest release at least three days old (Dependabot `cooldown: 3` and the manual bumps' `--before`/`exclude-newer` cutoff). A security advisory bypasses the cooldown, since the deploy's osv-scanner refuses the day it lands.
- 2026-12-01: Production bills model calls to the API credit (`ANTHROPIC_API_KEY` on the box, from 1Password); the dev stack and `make judges` stay on the Claude plan's OAuth token. A green local run therefore says nothing about production's authentication; the prod worker's SDK init (`apiKeySource`) does.
- 2026-12-01: Postgres major upgrades run in place with pgautoupgrade's one-shot mode (`pg_upgrade --link`), rehearsed first on a restored backup with Temporal on top, in a stop window outside 10:00-11:45 UTC. The rollback is a copy of the volume taken just before; logical replication is not worth its moving parts for a once-a-day pipeline.
- 2026-12-01: The Codex judge's version moves by hand within the range promptfoo's codex-sdk provider accepts (`bin/tests/test_codex_judge_pins.py`); the CLI and the SDK share one version.
- 2026-12-01: The judges' planted-defect control runs once per judge version (a fingerprint of the judge's config, rubric, prompt and scoring code, control fixture and versions), not once per fixture; a judges run with any rep missing is incomplete, never a pass.
- 2026-12-01: No run that spends tokens before a deploy. The tests, the deploy's own worker-polling check and the first production run with its alerts carry it; `make digest-start LIMIT=N` exists for a deliberate check when a change touches how a model is called.
- 2026-12-01: COHERENCE keeps reading full article text. A sentence-excerpt arm cut its cost by 70% but failed the pre-registered agreement rule and missed real defects (branch `exp/coherence-evidence`, `evals/experiments/2026-12-01-coherence-evidence/` there).
