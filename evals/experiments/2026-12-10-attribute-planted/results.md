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

## Results

(pending)
