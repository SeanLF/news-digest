# A COHERENCE prompt for Sonnet 5.6 medium with fewer false flags (rule written before any call, 2026-12-22)

In `../repair-coherence`, 5.6 medium found every real error 5.5 found and about 30 more, but raised 4 false flags of 46 where 5.5
raised none. A flagged story whose repair fails its recheck is dropped whole, so a false flag can cost a story.
Two causes: a faithful translation called a misquote, and a figure or status one cited article gives called wrong because
another cited article gives a different or later one.

## What runs

| arm | model | prompt |
|---|---|---|
| 55-a, 55-b | 5.5 | today's (the noise floor) |
| 56-today | 5.6 medium | today's |
| 56-precise | 5.6 medium | `agents-precise`: today's, with one sentence changed and two exceptions added |
| 56-lean | 5.6 medium | `agents-lean`: the same rules as precise, said once; the output contract is unchanged |

- The prompts were written from runs 382-393 only. The test is runs 340-353: 14 issues, all with drafts, corpus and full text.
- Judge: the one in `../repair-coherence` (claude-opus-5-5, blind, 3 answers, majority; 54 of 54 on its calibration, so not
  calibrated again).
- **Every** flag of every arm is judged on its own objection. Real: upheld. False: not upheld, even if the field has another fault
  that a different arm named. On runs 382-393 this gives the same 4 false flags among the 37 disputed fields; the 9 fields all
  arms flagged were not judged there, and are here.

## Decision, per variant

1. **False flags**: at most the higher 5.5 arm's, plus 5% of the fields the variant flagged.
   Why 5%: today's prompt had 4 of 46 (8.7%), so 5% asks for clearly fewer, and at 10% the unchanged prompt would pass.
2. **Real errors found**: at least 90% of 56-today's.

PASS needs both. If both variants pass, take the one with fewer false flags; if equal, `precise`, the smaller change.
If 56-today is itself within limit 1 on these runs, the tally says so: a variant is then not needed.

Failed calls are not replayed:
- a variant's failed run counts as no errors found there, and its false flags are compared only over the runs it finished;
- a run where 55-a, 55-b or 56-today failed leaves every arm, since it would move the bar. Fewer than 12 runs left: no decision.

A case with fewer than 3 judge answers: no decision. Run the judge again and give `tally.ts` both files; the second only fills gaps.
`tally.ts` applies all of this, and `check.ts` tests it on made-up results.

## What this cannot show

- Small differences. If a variant flags about 54 fields and 5.5 has no false flag, the limit is 2. By a Poisson estimate a
  variant still at 8.7% false passes limit 1 about 15% of the time, one at 4% 63%, one at 2% 90%.
- 5.6's own rerun noise: 56-today runs once, so a variant near 90% could be on either side by chance.
- Errors no arm flags.
- What a swap does to finished issues. REPAIR's recheck reads the same prompt; that needs `../chain` run with the winner.

## Result (2026-12-22)

70 replays and 942 judge calls, none failed.

| arm | flagged | real | false | false, article not supplied |
|---|---|---|---|---|
| 55-a, 55-b | 47, 43 | 13, 9 | 0, 0 | 34, 34 |
| 56-today | 81 | 42 | 5 | 34 |
| 56-precise | 71 | 37 (88%) | 0 | 34 |
| 56-lean | 72 | 38 (90%) | 0 | 34 |

By the rule as written: **lean passes**, precise fails (it loses more than 10% of the real errors), today's prompt is over the limit.

The last column is a fault of the test, found after the tally: in runs up to 377 some `reporting_varies` angles cite an article outside
the story's sources, which the checker is not given and the judge is. Every arm flags all 34, correctly, as not verifiable. The split
uses the stored sources, not the judge. The verdicts are the same with those 34 in or out.

Lean clears the 90% bar by a fraction of one error (38 found, 37.8 needed) on one replay, so it is a candidate, not a proven
replacement. It still has to go through the full chain, where REPAIR's recheck reads the same prompt.
