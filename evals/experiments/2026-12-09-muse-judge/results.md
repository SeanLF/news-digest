# Muse as a whole-digest judge (2026-12-09)

Question: can Meta's Muse (free API until 2026-12-15) take the second-family judge seat that Codex
holds in `eval:judges` (Codex is out of quota until 2026-12-10, and #81 is about its budget)?

Instrument: the gate's own rubric (`digest/gate/rubric.md`), verdict parser (`parseVerdicts`) and
control scorer (`catches`, `CONTROL_MIN_RECALL` = 0.8). Muse has no file tools over the plain
Responses API, so the day's inputs (article CSVs, full text, selections) are inlined in the prompt,
URLs scrubbed, where the Claude and Codex judges read the same files from their working directory.
That is the one difference in shape.

Arms: `muse-ember-1.1` at reasoning effort max and at high. (A `muse-spark-1.3` arm was dropped before any result was read: only ember is known to be free.)
Tests: the 11 fixtures with a planted copy (day-300, 345, 349, 353-358, 360, 361), each planted
(3 plants) and clean, 5 reps.

## Decision rule (written before any run)

An arm qualifies for the judge seat only if all three hold:

1. Planted recall pooled over 11 fixtures x 5 reps >= 0.80, and per-fixture recall >= 0.80 on at
   least 9 of 11.
2. Unreadable outputs (no parseable verdict array) <= 2 of the 110 calls.
3. On the clean digests, its criterion-1 and criterion-2 pass rates are each within 0.10 of the
   Claude judge's stored pass rates for the same fixtures (`evals/results/judges/*-report.json`):
   a judge that fails everything is not catching plants, it is noise.

Otherwise the arm fails; the result is reported and nothing changes.

## Results: incomplete, no verdict

Stopped at 2026-12-09 21:36Z after 17 of 220 calls: every later call got HTTP 429
`organization_spend_limit_exceeded` ("Monthly spend limit reached") from api.meta.ai, so something on
the key is billed (the first launch's spark-1.3 calls, or ember on this team's key: unknown without
the billing page). Raising the limit is the user's decision.

What the 17 calls show, not enough for the rule (it needs 11 fixtures x 5 reps per arm):

| arm | fixture | planted: plants caught | clean: parseable |
|---|---|---|---|
| ember-max | day-300 | 3/3 in 5 of 5 reps | 4 of 4 |
| ember-high | day-300 | 3/3 in 5 of 5 reps | 3 of 3 |
| ember-high (smoke run) | day-361 | 3/3 in 1 of 1 | - |

Tokens per call: ~85k prompt, ~37k completion (max) and ~36k (high).
Resume: the promptfoo state is in `data/muse-judge/pfdb` (gitignored); mount it as PROMPTFOO_CONFIG_DIR and run `promptfoo eval --resume` once the key is usable again.
