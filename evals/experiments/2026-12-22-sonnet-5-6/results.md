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
