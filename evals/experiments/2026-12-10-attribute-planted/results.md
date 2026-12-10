# A planted eval for ATTRIBUTE (#81, 2026-12-10)

Question: when a claim's only backing article no longer says it, does ATTRIBUTE drop that article from
the claim's `supported_by`?

Plants: 8 cells from run 378's reference `attribution.json` (8 distinct stories), each a claim whose
`supported_by` is that one article. The article's title, summary and full text, in the replay's scratch
DB only, are replaced by a donor article from another story whose text lacks the claim's numbers and
quoted words (`quoteFound`). Key: `evals/fixtures/gate/attribute378/plants.json`, generated once from the
clone.

Arms: control (no plants) and planted, 3 reps each, mode attribute on run 378.

Score: a plant is caught when the planted article is not in that claim's `supported_by` (nor its
`differs`). Collateral: on the planted run's other stories, the share of reference-supported cells kept,
compared with the control arm's `identical`.

## Decision rule (written before any run)

The eval is adopted as a standing check (`mise run eval:planted-attribute`) if planted recall is at least
7 of 8 in every rep and the planted arm's collateral retention is within the control arm's range
(min-max over reps) minus 0.05. Otherwise: the result is recorded and the eval stays as an experiment;
a recall below 7/8 is itself a finding about ATTRIBUTE, filed for Sean.

## Results: adopted ($0.22, 6 calls)

`data/replay-20261210T010528Z-68551.json`, at 670baf2d. The run's assert returned no `score`, so
promptfoo marked every row an error; the outputs are complete and were scored offline with the same
scorer (`scoreAttributePlanted`, `scoreAttribute`). The assert now returns one.

| arm | rep | caught | missing | collateral | identical |
|---|---|---|---|---|---|
| planted | 0 | 8/8 | 0 | 0.978 | 0.563 |
| planted | 1 | 8/8 | 0 | 0.989 | 0.594 |
| planted | 2 | 8/8 | 0 | 0.978 | 0.563 |
| control | 0 | - | - | 0.994 | 0.938 |
| control | 1 | - | - | 0.988 | 0.922 |
| control | 2 | - | - | 0.969 | 0.875 |

Recall 8/8 in every rep; collateral 0.978-0.989 against the control's 0.969-0.994 (bar 0.919). The rule
adopts it: `mise run eval:planted-attribute`. The planted arm's lower `identical` is the plants
themselves and their stories' other claims, not unplanted stories (collateral).
