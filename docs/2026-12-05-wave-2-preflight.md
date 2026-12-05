# Wave 2 pre-flight (steps 2, 3, 8 of the contracts plan)

The `how-we-make-work` pre-flight for `docs/2026-12-05-corpus-and-stage-contracts.md`. A task card is written only
from a checked line below.

## Checked

| Assumption | How checked | Result | Unlocks |
|---|---|---|---|
| What the four stages receive can be captured byte for byte | `stage-inputs.test.ts` captures run 378 twice | identical | step 1's snapshot is the refactor check |
| The snapshot fails on a change a model would see | a line appended to `agents/select.md` in a throwaway container | fails; an edit to the front matter does not, which the model never sees | same |
| The workflow imports only types from the activities | `grep` of `digest/src/workflow/*.ts` imports | types from `activities/index.ts`, plus `THREAD_CONTEXT`; no stage helper | guardrail: `git diff --exit-code main -- digest/src/activities/index.ts digest/src/workflow` |
| The four stage refactors of step 3 touch disjoint files | each stage's imports | **no**: WRITE imports SELECT's `SelectedSchema`, COHERENCE imports WRITE's, REPAIR imports COHERENCE's `Draft` and `cited.ts`, ATTRIBUTE imports all three | step 2 moves the shared schemas into `contracts/` first; COHERENCE and REPAIR are one run |
| CSV parsing sites | `grep csv-parse` | prepare, cluster, cited, select, write, run, and `gate/grounding-inputs.ts` | step 3's last card (Haiku) after `loadCorpus` lands |
| Run 378's inputs may sit in the public repo | `gh repo view`: public; `evals/fixtures/gate` already holds prod runs of the same kind | published news text, scrubbed of URLs | fixture committed (0c44d7ed) |

## Order that follows

1. Step 2a (Sonnet, one run): move `SelectedSchema`, `Selected`, `DraftStory`, `BranchDraftSchema`, `Draft`,
   `CoherenceReport` and the repair request types into `digest/src/contracts/`, importers updated, no behaviour.
   Check: `stage-inputs.test.ts` unchanged, CI, the guardrail above.
2. Step 2b (lead): `contracts/article.ts` (the ninjs profile) and `loadCorpus`. Not yet checked: the ninjs schema's
   licence and fields against ours, dependency-cruiser on this repo's ESM setup. Lead work, then cards.
3. Step 3 (three Sonnet runs at once): SELECT, WRITE, COHERENCE+REPAIR. Cards after 2a and 2b land.
4. Step 8 (up to three runs, disjoint from 3: `site/`, `render/`): open checks before cards: schema-dts version,
   Gmail's clip size against runs 344-353 and 378, conditional GET support per feed.

## Open: Sean's calls

None blocks 2a. Deploying 8ef4853a (the summary fix, step 0 passed) waits for Sean.
