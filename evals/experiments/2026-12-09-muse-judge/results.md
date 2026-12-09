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

## Results

(pending)
