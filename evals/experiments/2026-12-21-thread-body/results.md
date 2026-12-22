# Thread-day body: the thread's text or the writer's summary (exploratory)

Question: does the paragraph stay on its headline's story, and what does a returning reader lose when the writer's summary
replaces the thread's text? This does not gate the deletion (`docs/decisions.md`, 2026-12-21), whose reason is that one
checked writer replaces two; it shows what readers gain and lose.

- Judge: Opus 5.5 on the plan, no tools, one paragraph per call, never told which text it reads (`judge.yaml`).
- Sample: 80 thread stories from runs 307-393, both texts of each (`cases.py`, seed 1221), 2 reps.
- Control, first: 20 planted paragraphs (a summary's opening plus the opening of a different story that shares a name with
  its headline), the same 20 openings unplanted, and 20 paragraphs identical to the previous issue's.

## How it is read (written before the run)

Model answers do not repeat exactly, so no bar is set on repeatability. An answer counts when both reps give it; the
"either rep" count is reported beside it as the noise floor. A difference between the two texts is called real only when
one text's both-reps count exceeds the other's either-rep count. If the control misses more than 2 of 20 of any kind,
the judge's answer to that question is not used.

## Results (2026-12-22 UTC, 440 calls, $11.63 API-equivalent, on the plan)

Control, two passes: clean 20/20 and stale 20/20 on the first, planted 18/20; 58/60 on the second. The judge is used.
The first pass's ledger line says fail at 0/60: the assertion had a syntax error, and the same answers scored by hand
give the counts above.

| of 80 paragraphs, both reps (either rep) | thread's text | writer's summary |
|---|---|---|
| has an off-story sentence | 21 (23) | 14 (16) |
| opens on an off-story sentence | 5 | 0 |
| reports the headline's main claim | 72 (73) | 80 (80) |
| has something new since the last issue | 80 (80) | 80 (80) |

- A returning reader loses nothing this can see: every summary had something new.
- The thread's text missed its own headline's claim in 7 of 80; the summary never did.
- Off-story sentences fall by about a third, not to zero: the writer also folds a second event into 14 of 80. The gap
  passes the reading rule (21 against 16) but is small for one sample. The citation count (29.5%) overstates what the
  deletion fixes, since an uncited fact is often on-story.
