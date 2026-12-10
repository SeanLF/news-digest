# REPAIR replay on past runs (2026-12-10)

Question: does REPAIR, with #76's story_id patches, failure_kinds and the #74 prompt, still repair real
runs? No eval had run it; the dev run 382 needed no repair.

Instrument: a new replay mode `repair`. On a copy of the clone, it re-runs REPAIR on a stored run with
current code, from that run's stored coherence report, and applies the patches as a run does.

Runs: the last six production runs with a repair: 373, 375, 376, 377, 379, 380. 3 reps each.

## Decision rule (written before any run)

Pass if, on every run and rep:
1. no call fails and no patch is rejected by the code (unknown story_id, malformed patch);
2. every story the request names gets a patch (correct or delete), as the run's stored repair did;
3. each claim marked contradicted is corrected, not deleted, and each claim marked unsupported is
   deleted, not corrected, unless the stored production repair did the same thing.
Fail on any run: no deploy of REPAIR's change until it is fixed or reverted.

## Results

(pending)

## Rule, revised before any run (2026-12-10, supersedes the rule above)

A repair is judgement: a contradicted claim can be corrected several right ways, so agreement with the
stored production repair is reported, never a bar.

Runs: every past run with a REPAIR call whose stored inputs load in today's format (85 have a call;
runs that do not load are counted and listed, not failures). 1 replay each, on the production model.

Hard checks (code), every replayed run: no call fails; no patch rejected by the code; every story the
request names gets a patch.

Judgement: Ember (muse-ember-1.1, effort high) judges each repaired story 3 times, given the request, the
story before and after, and its cited articles. Per claim: fixed (unsupported claim gone, or
contradicted claim now says what the sources say); new text supported; nothing else in the story
damaged. A story is clean when 2 of 3 reps find no problem. Opus then reads every story that is not
clean and every story whose reps disagree, and rules on each: a real problem, or the judge was wrong.

Pass: hard checks hold on every run, and Opus finds real problems in at most 5% of repaired stories,
none of them a repair that adds an unsupported claim. Fail: REPAIR's change is not deployed until fixed
or reverted.
