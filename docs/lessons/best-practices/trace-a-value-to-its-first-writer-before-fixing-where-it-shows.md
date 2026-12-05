---
title: Trace a value back to the first code that changes it before fixing it where it shows up, and test the path from that point
date: 2026-12-05
category: best-practices
module: fetch, prepare, write, coherence
problem_type: logic_error
severity: medium
applies_when:
  - A model wrote something odd about its input ("the source text is cut off"), and you are about to fix the stage that built that input
  - A fix to a cap, a filter or a format sits in the middle of a pipeline
  - A test calls the fixed function directly with hand-made input
tags: [truncation, summaries, fetch, prepare, pipeline, testing, review]
---

Run 378's Le Monde story said "the source text is cut off before further detail". Prepare cut every
feed summary to 200 characters mid-word, so that is where the fix went. Prepare's own tests passed.
The review then fed a real RSS item through `parseArticles` and found that fetch had already cut every
raw summary, HTML included, to 500 characters, also mid-word and unmarked. In production the fix did
nothing beyond moving the fragment from 200 characters to 500. The claim that "the `articles` table
holds the full summary" was wrong for the same reason: the table stores what fetch kept.

## The shape

- A value can be cut, escaped or dropped by every stage it passes through. Before fixing the stage
  where the damage shows, grep every stage upstream of it, back to the code that reads the source.
  Here that was `cap(` in `fetch/feeds.ts`, `truncate(` in `prepare`, and `.slice(0, SUMMARY_CAP)` in
  cluster-extract: three caps on one field.
- A test that calls the fixed function directly proves the function, not the pipeline. Add one test
  that starts from the raw source shape (an RSS body) and ends at what the model reads.
- Read a cap's number as a clue: a 200 cap downstream of a 500 cap is a sign that a third cap exists.

## Related

- [[a-change-upstream-of-select-is-an-editorial-change]]
- `docs/mistakes.md`, 2026-12-05
