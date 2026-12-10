# Filtering WRITE's week of headlines: what would a filter lose? (#79, 2026-12-09)

Question: WRITE gets every headline of the past week (`recent_digest_headlines.txt`, one line per
distinct digest headline, ~106 lines on run 378) so a writer can lead with what changed when its story
continues one. Can a per-story filter cut that without dropping a headline about the same continuing
story?

Data: runs 379, 380, 381 from digest_clone (backup 2026-12-09T171508Z): each run's
`recent_digest_headlines.txt`, `selections.json` and `cluster_tags.json`.

Judge: `muse-ember-1.1` (effort high; it qualified as a whole-digest judge today), one call per story:
today's headline, summary and tags, and the run's full headline list; it returns the line numbers that
report the same continuing story. 3 reps; a headline is relevant to a story when 2 of 3 reps mark it.

Filters, computable at WRITE time from the story's cluster tags:
- E: keep a past headline sharing at least one tag entity (case-insensitive, whole words).
- T(0.1), T(0.2), T(0.3): keep a past headline whose tf-idf cosine with the story's headline, primary
  event and keywords is at least the cut-off.
- each also as "+Y": yesterday's headlines always kept.

## Decision rule (written before any run)

A filter qualifies only if, over every story of the three runs, it drops no relevant headline. Among
qualifying filters the one keeping the fewest lines is the candidate; if none qualifies, nothing ships
(as #79 says). The candidate is a proposal, built and replayed separately.

## Results: no filter qualifies; nothing ships (132 judge calls, $0, 2 min)

Runs 379-381: 106, 107 and 105 headlines; 44 stories, all mapped to their cluster's tags. The judge's
output parsed in 132 of 132 calls. 24 of the 44 stories continue earlier coverage, with 70 relevant
headlines between them (marked in 2 of 3 reps).

| filter | lines kept per story | of the list | relevant dropped (of 70) | stories losing one |
|---|---|---|---|---|
| E | 5.9 | 5.6% | 28 | 10 |
| T0.1 | 3.5 | 3.3% | 20 | 9 |
| T0.2 | 0.8 | 0.8% | 44 | 16 |
| T0.3 | 0.3 | 0.3% | 61 | 19 |
| E+Y | 19.8 | 18.7% | 23 | 9 |
| T0.1+Y | 17.5 | 16.5% | 18 | 7 |
| T0.2+Y | 15.3 | 14.4% | 36 | 13 |
| T0.3+Y | 14.8 | 14.0% | 48 | 16 |

Every filter drops headlines about the same continuing story: a development is often headlined with
words the story's tags do not share. #79 stays as it is: WRITE keeps the whole week.

Harness: `export.ts` (clone to `data/write-headlines/`), `filters.ts`, `judge.yaml`, `score.ts`; run
`node <dir>/score.ts <promptfoo output>` from `digest/`.
