# WRITE, COHERENCE and REPAIR run in sequence (rule written before any call, 2026-12-22)

The single-stage tests (`../results.md`) left one question: 5.6's checker finds far more real errors but failed on false flags, and
nobody has seen what four times the flags does to a finished issue. A flagged story whose repair fails its recheck is dropped whole.

## What runs

Runs 382-393 (12 issues, 185 stories), from the stored picks and full text, through the production activities: write every story,
check, repair with its recheck, assemble. Each writer arm drafts an issue once and every checker arm below it gets those same drafts.

| arm | WRITE | COHERENCE, REPAIR and the recheck |
|---|---|---|
| 55-a, 55-b | 5.5 | 5.5 (two separate drafts: the noise floor) |
| 55-c56 | 5.5 (55-a's drafts) | 5.6 medium |
| 56-c55 | 5.6 medium | 5.5 |
| 56-c56 | 5.6 medium (the same drafts) | 5.6 medium |

## What is counted, in the finished issue

1. **Errors**: fields with a confirmed fault. An auditor (claude-opus-5-5, one answer) lists the faults in each finished story
   from its cited articles. Each fault then goes to the objection judge of `../repair-coherence` (calibrated 54 of 54), 3 answers,
   majority. A field counts once. Neither sees the arm; a story that is identical in two arms is judged once.
2. **Dropped stories**.
3. Reported, not decided on: errors the auditor calls `fact` rather than `wording`, blanked "why it matters", dropped angles,
   stories repaired, words, cost, time.

## Calibration, first

The auditor gets the 27 planted passages of `../repair-coherence/calibration.jsonl`. It is used only if a fault it lists quotes the
planted words in at least 25 of 27. If not, stop: no decision here. Its false alarms are left to the objection judge.

## Decision

Error allowance = the gap between 55-a and 55-b, at least 5. Drop allowance = the gap between them, at least 2.
Each of the three arms with 5.6 in it:

- **PASS**: errors below the lower 5.5 arm by more than the allowance, and dropped stories at most the higher 5.5 arm plus its
  allowance, and no failed run.
- **FAIL**: errors above the higher 5.5 arm by more than the allowance, or drops over the limit, or a failed run.
- **NO GAIN**: the rest.

Of the arms that pass, propose the one with the fewest errors; if two are within the allowance, the one with fewer drops, then the
cheaper. A run where any arm fails leaves all arms, and is listed. The result is a proposal: Sean decides the swap and the cost.

## What this cannot show

- Errors the auditor misses in every arm. The comparison is fair, the absolute count is a floor.
- Full text is what production fetched. A draft citing an article outside it is checked on the article's summary, in every arm.
- Attribution, threads and rendering are not run. SELECT stays on 5.5's stored picks.
- The auditor and judge are Claude models. 12 issues from two weeks are one sample.
