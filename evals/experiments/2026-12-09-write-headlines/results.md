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

## Results

(pending)
