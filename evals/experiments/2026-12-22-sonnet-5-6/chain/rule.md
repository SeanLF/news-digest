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

**Failed runs** (added before any result was seen): production retries REPAIR twice and parks a run whose COHERENCE fails. The harness
tries REPAIR once, so a run that failed only there is replayed once more, all arms, and the second result stands. A failed WRITE (after
its own three attempts) or COHERENCE counts as it falls. A call that never reached a model (login, network) is no result: rerun it.

## What this cannot show

- Errors the auditor misses in every arm. The comparison is fair, the absolute count is a floor.
- Full text is what production fetched. A draft citing an article outside it is checked on the article's summary, in every arm.
- Attribution, threads and rendering are not run. SELECT stays on 5.5's stored picks.
- The auditor and judge are Claude models. 12 issues from two weeks are one sample.

## Added: is `main` as good as production? (written 2026-12-22, before any result of either run was seen)

`main` carries 15 commits production does not have, among them new WRITE and REPAIR prompts and a new REPAIR contract. COHERENCE's
28% on 2026-12-10 is not one of the questions: its prompt body has the same hash at efffacf3 and on `main` (only the frontmatter
description differs, which `parseAgentSpec` drops), so that test compared a prompt with itself.

Arms prod-a and prod-b: the same harness and runs, from a checkout of 00e7e9eb (production's pipeline code and prompts, 5.5), two
separate drafts. They are compared with 55-a and 55-b (`main` on 5.5), audited and judged together with them.
With M and P the sums over each pair of arms, and the allowance = the larger of the two within-pair gaps, at least 5 errors and 2 drops:

- **main is worse**: M's errors exceed P's by more than twice the error allowance, or M's drops exceed P's by more than twice the
  drop allowance, or a `main` run fails where production's does not.
- **no worse**: neither. **Better**: P's errors exceed M's by more than twice the allowance, and drops are no worse.

It covers WRITE, COHERENCE and REPAIR only. SELECT's change was kept on 2026-12-10 against its own noise floor; clustering,
attribution and threads are not run here.

## Added: a second set (written 2026-12-22, before any result of the first was seen)

Runs 354-365, which share no run with the first set or the judge's calibration (366-381). Same arms, production included, same rules,
decided on their own. A swap is proposed only for an arm that passes on both sets; "main is worse" on either set stands until explained.
