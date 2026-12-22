# SELECT on Sonnet 5.6: are its picks as good, does reading every file help, does a lean prompt help?

Written 2026-12-22, before any replay or judge call of this test. There is no golden set: picks are judgement.

## Arms (runs 382-393, 2 reps, 24 selections an arm)

| arm | model, effort | prompt |
|---|---|---|
| 55 | Sonnet 5.5, high (as shipped) | today's; it greps candidate rows |
| 55-again | the same | the same: the noise floor |
| 56-all | Sonnet 5.6, medium | today's; it reads every article file |
| 56-grep | Sonnet 5.6, medium | `agents-variant`: one line of select.md changed, to grep only the candidates' rows |
| 56-lean | Sonnet 5.6, medium | `agents-lean`: select.md rewritten, 702 words to about 365 |

Each new arm is compared with 55. 56-all against 56-grep isolates the reading, 56-lean against 56-all isolates the prompt.

## What the lean prompt leaves out

- How to read the files: "ALL `articles_*.csv`", when to use Read or Grep, "skip if not found", the numbered steps, "write no files".
- Repeats of "be selective": "hold to these", "small and ruthless", "cut hard", the padding line, the whole "Be selective" paragraph.
  Kept once: when a choice is close, leave the story out.
- "Merge" as an option for two clusters on one situation (the output cannot merge clusters); it keeps the stronger.
- "Pick representative article_ids", which contradicts "include ALL relevant article_ids". The second stays.
- For the blurb: the example, the sample ids, the reasons, the warning that a bad one is discarded, and what to write when only
  out-of-scope stories were dropped.
- "Never count positions" (copying `cluster_id` exactly stays).

Nothing editorial is softened: "always include a story on a genuinely new topic" stays (restored by the lead before any run).
Added: a sentence on who the reader is.

## Judge

Opus 5.5, blind, each pair in both orders, given the day's clusters with sample titles, the recap, yesterday's headlines, both
selections and a computed list of their differences. It names defects by side, kind and cluster. The tally discards a defect the
picks contradict or both sides share. A verdict or a defect counts only when both orders give it.

**Calibration first**, on production's picks of runs 353-381: 29 identical pairs, 29 with a sports, recipe or film cluster added,
24 with a must-know story dropped (the largest of at least 8 articles that no other pick shares a name with, since a story another
pick covers is not missed). The judge is used only if both orders give the right answer on at least 80% of identical pairs
and 90% of each planted kind, the bars of 2026-12-10. If it fails, stop: `judge.yaml` is not run.

## Decision rule

Before judging, from `tally.py replay`:
- An arm with a failed call that 55 does not have stops there until the cause is known.
- 56-grep must take in under half of 56-all's new input tokens. If not, it did not do what its prompt says and the reading question
  is not answered.

For a comparison, over its 24 pairs: D = pairs where the new arm has a confirmed one-sided defect, minus pairs where the control
has one; L = pairs the new arm loses, minus pairs it wins. The noise floor is D and L of 55-again against 55, and the margin
M = the largest of 4, |D| and |L| of the floor. Not readable if M is over 6, or if a comparison has under 22 settled pairs.

- **56-all, 56-grep and 56-lean against 55**: "at least as good" if D and L are both at most 2; "worse" if either is over M;
  otherwise undecided, which counts as not shown.
- **Reading every file** buys better picks only if 56-all beats 56-grep by more than 2 on both D and L and by more than M on
  one. Otherwise no gain is shown, and three times the cost is not justified.
- **The lean prompt** is better than today's by the same test against 56-all, worse if D or L is over M, else no difference shown.

An arm is proposed for production only if it is at least as good as 55. Among those, take the cheapest, unless reading or the lean
prompt is shown better. If none qualifies, SELECT stays on 5.5.

## What this cannot show

- Small differences. By simulation (12 days, 2 reps, 23% of selections with a defect, the rate of 2026-12-10), on D alone: an arm as
  good as 55 is called at least as good 79% of the time and worse 7%. An arm with twice the defects is called worse 59% of the
  time and still passes 19%. L is a second condition, so real pass rates are lower. Three arms get a chance to pass.
- 24 pairs are 12 days seen twice, not 24 independent days.
- Model apart from effort: 5.5 runs at high, 5.6 at medium. The noise floor is 5.5's; 5.6's own rerun is not judged, only its
  overlap between reps.
- Article ids, the blurb and the weekly recap: the judge does not see them. 5.6 sometimes passes on fewer of a cluster's
  articles, which the writer would feel. The published issue is not judged either.
- Whether the judge catches a repeat, a wrong tier or a duplicate: only dropped and added stories are planted, one per pair,
  while real pairs differ in many places at once.
- Whether 5.5, 5.6 and Opus share a blind spot: all are Claude models.
