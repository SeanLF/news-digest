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
