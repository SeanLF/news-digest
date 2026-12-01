# Mistakes

One row per agent mistake that the user or a reviewer corrected. On the second occurrence, add a check (`bin/ci` or a hook) and link it here.

| Date | Mistake | Count | Check |
|---|---|---|---|
| 2026-12-01 | Held trafilatura 2.4 on its release notes alone ("tables are now removed") instead of measuring; a $0 extraction comparison on 64 real pages showed no article text lost. Questioned by the user. | 1 | — |
| 2026-12-01 | Kept the Codex judge on an old version "so the pending gate stays comparable" when promptfoo already accepted a newer one. Corrected by the user. | 1 | — |
| 2026-12-01 | `digest/scripts/judges.sh` ignored promptfoo's exit code and exported the eval named "latest", so a run that failed to start scored the previous run's results and recorded a pass under the new sha. Found by an adversarial reviewer. | 1 | — |
| 2026-12-01 | The judge-version fingerprint left out the planted fixture's article files and the code that builds the prompt and scores the control, so a stale control could be reused. Found by an adversarial reviewer. | 1 | `control-cache.test.ts`: the key covers every local module `judge-prompt` imports |
| 2026-12-01 | Proposed a token-spending smoke run before every deploy, when the tests, the deploy's polling check and the first production run already carry it. Corrected by the user. | 1 | — |
| 2026-12-01 | Started a full 39-source local run without looking for the article cap the Python pipeline had; the user pointed at it, and it is now `make digest-start LIMIT=N`. | 1 | — |
| 2026-12-01 | Worktree agents left their CI databases running and ran full parallel CI, holding the Mac at load 40-66 while the user watched TV. Reported by the user through the third-cut session. | 1 | — |
