# Mistakes

One row per agent mistake that the user or a reviewer corrected. On the second occurrence, add a check (`bin/ci` or a hook) and link it here.

| Date | Mistake | Count | Check |
|---|---|---|---|
| 2026-08-31 | A prompt's frontmatter cited a recall figure as settled fact when the labels behind it were model-generated and later revised; prose asserting a measurement goes stale. Corrected by the user. | 1 | the comment ban in `npm run lint` (code, templates, design) |
| 2026-09-03 | Ran `rm -rf` on shell variables with globs in the same command. Interrupted by the user ("too risky"). | 1 | — |
| 2026-09-03 | Ran a harness after the gate it depended on failed, then tried to push eleven commits nobody was waiting on. Corrected by the user. | 1 | — |
| 2026-09-03 | Cloned the 176 MB prod database to read a shipped digest when the MCP tools serve it. Questioned by the user. | 1 | — |
| 2026-09-18 | Two open-ended adversarial reviews on a 25-line fix took an hour of wall clock. Corrected by the user. | 1 | — |
| 2026-09-21 | Asked about routine decisions the user had delegated: whether to push commits (four times on 2026-09-21), blocking on approval while the user was away (2026-09-28, "you're gating on me again"), asking "shall I build it?" after a design question (2026-12-03, "you're gating"), and ending a turn a third of the way through a handed-over plan with "should I go on?" (2026-12-05, "you stopped 1/3 done?"). | 4 | No matcher can see a needless question; second occurrence, rule kept in the agent's memory. |
| 2026-09-22 | Hand-rolled a band runner, a gate CLI and a judge runner when promptfoo does all three. Corrected by the user. | 1 | — |
| 2026-09-23 | Agents' leftovers swamped the Mac: worktrees, images and database copies filled the disk (ENOSPC, OrbStack down) on 2026-09-23; agent CI databases and parallel full CI held load at 40-66 on 2026-12-01. Found by the user both times. | 2 | Needs a check: second occurrence on 2026-12-01. |
| 2026-09-24 | Reported a subagent's unverified result as fact ("it has run end to end"), then removed the compose project that held the evidence. Found by the user. | 1 | — |
| 2026-09-25 | Edited package.json with a script and let npm rewrite the lock unread, which silently downgraded `@anthropic-ai/sdk`. Caught by the user. | 1 | — |
| 2026-09-28 | Deployed on "what now" and "you stopped", which are not deploy requests. Corrected by the user. | 1 | — |
| 2026-10-07 | Ran 18 independent replays one at a time (about 50 minutes). Corrected by the user. | 1 | — |
| 2026-10-07 | Measured subscription concurrency with full replays instead of tiny calls, and kept inherited memory and concurrency caps the 48 GB Mac does not need. Corrected by the user. | 1 | — |
| 2026-11-05 | The commit hook took about 2 minutes, partly a test waiting out Temporal's own timeout to prove Temporal's behaviour. Corrected by the user. | 1 | vitest projects: the hook runs `--project unit`; server-backed tests are `*.temporal.test.ts`, pre-push only |
| 2026-12-01 | Held trafilatura 2.4 on its release notes alone ("tables are now removed") instead of measuring; a $0 extraction comparison on 64 real pages showed no article text lost. Questioned by the user. | 1 | — |
| 2026-12-01 | Kept the Codex judge on an old version "so the pending gate stays comparable" when promptfoo already accepted a newer one. Corrected by the user. | 1 | — |
| 2026-12-01 | `digest/scripts/judges.sh` ignored promptfoo's exit code and exported the eval named "latest", so a run that failed to start scored the previous run's results and recorded a pass under the new sha. Found by an adversarial reviewer. | 1 | — |
| 2026-12-01 | The judge-version fingerprint left out the planted fixture's article files and the code that builds the prompt and scores the control, so a stale control could be reused. Found by an adversarial reviewer. | 1 | `control-cache.test.ts`: the key covers every local module `judge-prompt` imports |
| 2026-12-01 | Proposed a token-spending smoke run before every deploy, when the tests, the deploy's polling check and the first production run already carry it. Corrected by the user. | 1 | — |
| 2026-12-01 | Started a full 39-source local run without looking for the article cap the Python pipeline had; the user pointed at it, and it is now `make digest-start LIMIT=N`. | 1 | — |
| 2026-12-03 | Moved the run from 10:25 to 11:25 UTC by editing four copies of the time across two repos (schedule, deploy guard, healthcheck cron, catch-up script), then proposed fixes that kept a copy or weakened the alarm, instead of one variable every consumer reads. Corrected by the user. | 1 | — |
| 2026-12-05 | Fixed the 200-character summary cut in prepare and tested it from prepare onward, without tracing the summary back to fetch, which cut it at 500 first; also told the user the `articles` table held full summaries when it holds the 500-character cut. Found by a reviewer. | 1 | — |
| 2026-12-05 | Landed react-email as a production dependency on CI's word alone. The CI image installs dev dependencies; the worker image's `npm ci --omit=dev` and its dev-tool check were never run, and they refuse the esbuild react-email declares. Main could not build its worker image until it was found. | 1 | — |
| 2026-12-05 | Offered the user fixes for react-email's esbuild after reading only the install page of its docs. The user asked twice to read further ("feels like you skimmed it"); the docs and the package (`sideEffects: false`, a components entry that never imports the CLI) point to a tree-shaken bundle. | 1 | — |
| 2026-12-05 | Reported step 9 as waiting only on a deploy when eight run activities still read the legacy files; the report described the model inputs, not every reader. Found by the user's question. | 1 | — |
| 2026-12-05 | Refused `@orpc/mcp` because it is a beta, when the plan had accepted a pinned beta for the MCP surface, and hand-wrote the tools on the MCP SDK instead. Questioned by the user ("look hand-rolled"). | 1 | — |
| 2026-12-05 | Pre-flight cards carried unchecked facts: axe routes that are not pages (`/subscribe` is POST-only, `/archive` a fragment, `/privacy` a redirect), an env inventory that missed 7 variables read through helpers, and a byline card on the wrong baseline commit. Found by the runs. | 1 | — |
| 2026-12-08 | The React Email port (step 10) checked visible text, links and size against the MJML render, but not layout in a mail client, and it dropped MJML's head rule `body{margin:0;padding:0}`. iPhone Mail then added about 24pt on each side of every issue from 2026-12-05. Found by the user in their inbox; fixed in b071690d. | 1 | `render.test.ts`: "zeroes the body's margin and padding in the head" |
