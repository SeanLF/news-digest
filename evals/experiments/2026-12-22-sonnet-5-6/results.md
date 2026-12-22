# Sonnet 5.6 for the four Sonnet stages (2026-12-22)

SELECT, WRITE, COHERENCE and REPAIR run on claude-sonnet-5-5. Sonnet 5.6 has the same price ($2/$10 per MTok) but its default
effort is medium where 5.5's is high; WRITE, COHERENCE and REPAIR set none, so a swap must set it.

## Screen (rule written before the run)

Arms: 5.5 as shipped (control), 5.6 at high, 5.6 at medium. Runs 390 and 392, one rep, main's prompts. It answers only
whether each stage completes, and its cost and time. An arm with a failed call that the control does not have stops there until
the cause is known. It says nothing about quality.

## Quality (rule to be written before its run, after the screen)

Runs 382-393, which no earlier experiment tuned on; the control runs twice, so its own disagreement is the noise floor.
COHERENCE is first judged on planted errors (`mise run eval:planted`), where the right answer is known.

### Screen result

SELECT, WRITE and COHERENCE complete on both runs at both efforts, no failures. Neither run needed a repair, so REPAIR made no
call and is **untested**.

| stage | 5.5 as shipped | 5.6 medium | 5.6 high |
|---|---|---|---|
| SELECT | $0.155, 28 s | $0.479, 26 s | $0.500, 40 s |
| WRITE (2 stories) | $0.139, 9 s | $0.153, 10 s | $0.169, 17 s |
| COHERENCE | $0.386, 67 s | $0.351, 68 s | $0.404, 102 s |

SELECT costs three times as much because 5.6 loads about 109,000 new input tokens a call against 27,000: it reads more of its
files. Whether 5.5 was skipping articles it is told to read is not checked.

## COHERENCE on planted errors (rule written before the run)

Fixture planted278 (8 planted fabrications, 24 clean fields), read-loop as in production, 5 reps per arm, 5.5 as control. An arm
passes if every rep catches 8 of 8 with at most 3 false drops, the bar in `gate/planted.yaml`. If the control fails too, the
fixture decides nothing. A pass means "no worse at catching planted errors", not "better".

### Planted result: all three arms pass

Every rep of every arm caught 8 of 8 with 1 false drop. The fixture is at its ceiling, so it shows no regression and cannot
show a gain. Mean per call: 5.5 $0.468 and 87 s; 5.6 medium $0.418 and 90 s; 5.6 high $0.526 and 148 s. High buys nothing here.

Still open: WRITE and SELECT quality, REPAIR on runs that needed one, COHERENCE on real drafts. No model is changed.

### Why SELECT costs three times as much (`select-trace.yaml`, `trace.py`; runs 390 and 392, one call each)

select.md says to read ALL `articles_*.csv`. 5.6 does: every file, 78,000-97,000 new tokens in one step. 5.5 does not: it reads
the clusters, chooses candidates by name, and greps only those articles' rows (8,000-13,000 new tokens for everything after the
clusters). Prices are equal; the difference is the article files. So today's SELECT leaves out most articles unread, against its
instructions. Whether reading them all gives better picks is not measured.

## Quality results (2026-12-22; each rule in its folder's rule.md, written before its run)

| stage | 5.6 at medium against 5.5 | by the rule |
|---|---|---|
| WRITE | wins 20 of 24 stories, loses 0-1; unsupported claims in 0 stories against 1 and 3 | pass, better |
| REPAIR | defects in 0 of 43 repaired stories against 2 and 2 | pass, no worse |
| SELECT, today's prompt | loses 10, wins 1 of 24; defects in 15 pairs against 5; $0.450 against $0.154 | worse |
| SELECT, grep the candidates | wins 8, loses 6; defects 6 against 6; $0.169 | at least as good |
| SELECT, lean prompt | wins 3, loses 4; defects 8 against 6; $0.176 | at least as good |
| COHERENCE | misses 0 real errors against 30 and 32; 4 false flags against 0 and 0 | **fail** (false flags) |

- WRITE at high: wins 18, loses 2; a claim in 1 story. No reason to pay for it over medium.
- WRITE, lean prompt on 5.6: beats 5.5 (18-19 wins) but has unsupported claims in 2 stories where today's prompt has 0, so it
  **fails**. The lead read all 7 flagged claims against the articles before unblinding; none was refuted. Two are true but not in
  the articles ("submarine base", "Argentine newspaper"). The judge missed the bar on deleted facts (13 of 20), so omissions decide
  nothing. "Ids in text" in the tally is a parsing error on outlet names with brackets, not a leak.
- Reading every article file made 5.6's picks worse than grepping (9 losses, 2 wins), at three times the cost.
- COHERENCE: 5.6 flagged 46 fields in 12 issues, 5.5 flagged 12 and 10. The judge upheld 33 of the 37 disputed fields, and 32 of
  those 33 texts are in the published issue. The lead read 14 of the 33, drawn at random, and agrees with all 14; most are small
  (a wrong attribution or stronger wording), some are plain errors (a minority government given a majority, a wrong venue). The allowance of 2
  false flags ignored how many real errors an arm finds. That is a flaw in the rule, not a pass.

Not tested: the stages together. Four times the flags means about four times the repairs, more cost and perhaps dropped stories, and
a better writer may leave fewer errors to find. That needs WRITE, COHERENCE and REPAIR run in sequence: see that section below.

The WRITE judge prefers shorter text: between the two 5.5 arms the shorter draft won 14 of 16 decided pairs, and 5.6 writes shorter
(98 words against 106-107). 5.6 at medium also won 14 of the 15 pairs where its own draft was the longer, so the result holds.
The three stages in sequence: `chain/rule.md`.

## WRITE, COHERENCE and REPAIR in sequence (2026-12-22, `chain/rule.md`)

Confirmed errors left in the finished stories, judged blind (audit, then three answers on each fault). Serious ones in brackets.

| arm | runs 382-393 | runs 354-365 | dropped | $ an issue |
|---|---|---|---|---|
| production, twice | 50 (9), 49 (7) | 62 (5), 55 (16) | 0, 0; 1, 0 | 1.08-1.30 |
| main on 5.5, twice | 38 (12), 44 (13) | 60 (11), 53 (11) | 0, 0; 0, 0 | 1.09-1.24 |
| 5.6 checks and repairs | 19 (2) | 43 (2) | 1; 2 | 1.23, 1.36 |
| 5.6 writes | 11 (2) | 22 (2) | 0; 0 | 1.28, 1.30 |
| 5.6 does all three | 9 (0) | 14 (0) | 0; 1 | 1.27, 1.28 |

By the rule every 5.6 arm passes on both sets, so the swap is proposed: 5.6 at medium for all three. Main against production: BETTER on
the first set, NO WORSE on the second. Main's serious errors are 47 against production's 37 over both sets; the rule set no limit for
them, production's own two arms have 5 and 16 on the same issues, and with 5.6 doing all three there are none. The judge is a Claude
model.

A checker prompt with fewer false alarms: `checker-precision/rule.md`. Lean passes there by a fraction of one error; it is not adopted,
because with 5.6 writing the checker flags few stories and no replay has run lean in the sequence.

## Threads (`threads/rule.md`)

The judge found 33 of 33 planted faults and faulted 0 of 25 clean facts. Main against production, runs 382-393: PASS, fact errors 50
against 56, link errors 9 against 9, good facts 286 against 258.

Telling the synthesis its thread's topic (`fix/thread-topic`, cb98323a), both arms summed, against main:

| | runs 382-393 | runs 354-365 |
|---|---|---|
| facts of another story | 43 to 4 | 18 to 3 |
| unsupported facts | 10 to 16 | 17 to 14 |
| good facts | 267 to 290 | 424 to 432 |
| by the rule | UNCLEAR (unsupported) | BETTER |

The first set decided nothing, so the second, on its own, decides: worth merging.
