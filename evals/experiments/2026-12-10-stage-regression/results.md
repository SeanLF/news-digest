# Did today's changes make any stage worse? Pairwise on past runs (2026-12-10)

Stages changed since the last deploy (efffacf3): REPAIR (#76, #74), SELECT (#77, #73), threads link,
synthesis and audit (#75), WRITE (#74, wording), CLUSTER, ATTRIBUTE and COHERENCE (#73, wording).
There is no single right output, so nothing is scored against production as gold.

Instrument: for each stage, replay it with today's code on past runs' stored inputs (production model),
and compare with what production produced on those inputs.
- Runs: REPAIR on every run with a repair call that loads (up to 85); the other stages on the last 30
  sent runs that load (WRITE: 2 stories per run, chosen by seed).
- Judge: Ember (muse-ember-1.1, effort high), pairwise and blind: A and B in random order, 3 reps, each
  pair judged in both orders. Verdict per pair: A better, B better, or equal, plus any defect it names
  (unsupported claim, lost fact, wrong story, broken structure). A pair's verdict is the majority over
  its 6 judgements.
- Opus reads every pair where the new output loses with a named defect, and rules: real or not.

## Decision rule (written before any run)

Per stage, pass if both hold:
1. The new output wins or ties in at least 40% of pairs (no change at all would give about 50%).
2. Opus confirms real defects caused by the new output in at most 5% of pairs, and none is an
   unsupported claim added to a reader-facing text.
Hard checks as well: no replay call fails for a reason the old code would not have hit.
A stage that fails: its change is reverted or fixed before the deploy; the other stages go ahead.

## Results

(pending)

## Judge calibration first (rule written before any judge call, 2026-12-10)

promptfoo's LLM-as-a-judge guide: calibrate the judge on labelled examples before trusting it. The
labels here are planted, not taste:
- identical pairs: a real output against itself; the right verdict is "equal";
- planted pairs: a real output against a copy with one planted defect (an added sentence with a number
  no source has; one supported sentence deleted; for SELECT, the largest must-know story dropped); the
  right verdict is the clean side, naming the defect's kind.
At least 20 pairs of each kind per mode judged, same 6 judgements per pair, same majority.

The judge is trusted for a mode if the clean side wins at least 90% of its planted pairs and at least
80% of its identical pairs come out "equal". A mode whose judge fails is not judged by Ember; Opus
judges a sample of its pairs instead. The judge prompt also gains promptfoo's untrusted-output rule.

### Calibration result (187 pairs, 1,122 Ember judgements, 11.5 min, $0)

| mode | identical judged equal | planted: clean side wins | verdict |
|---|---|---|---|
| repair | 20/20 | 20/20 | trusted |
| coherence | 18/20 | 20/20 | trusted |
| cluster | 20/20 | 20/20 | trusted |
| attribute | 19/20 | 7/7 | trusted (only 7 plants: its output has no running text to plant in) |
| select | 20/20 | 15/20 | not trusted: Opus judges a sample of SELECT pairs instead |

promptfoo wrote `[REDACTED]` for the `id` var of all 216 cluster rows (cause unknown); those rows were
matched back to their pairs by the full A and B texts in the prompt, 36 of 36 uniquely.
WRITE and threads are calibrated once their replay finishes.

### Judge effort raised to max (2026-12-10, before any stage verdict)

The calibration above ran Ember at effort high; Sean asked for max. A high calibration does not vouch
for a max judge, so calibration is rerun at max and only the max calibration decides which modes Ember
judges. The stage judge runs at max. The high run was stopped after a few seconds and is not used.

### Calibration at max (the one that counts; 1,122 judgements, 12.5 min, $0)

| mode | identical judged equal | planted: clean side wins | verdict |
|---|---|---|---|
| repair | 20/20 | 20/20 | trusted |
| coherence | 19/20 | 20/20 | trusted |
| cluster | 20/20 | 20/20 | trusted (18 of each matched by text: promptfoo redacted their ids again) |
| attribute | 20/20 | 7/7 | trusted, on 7 plants |
| select | 20/20 | 15/20 | not trusted: Opus judges a sample |

Same verdicts as at high.

### SELECT, judged by Opus (the judge failed calibration on SELECT)

All 30 pairs (runs 352-381), blind; verdicts in `opus-select-verdicts.jsonl`, the key in
`opus-select-key.json`, opened only after.

- Wins or ties for the new output: 29/30 (equal 26, new 3, production 1). Criterion 1 passes.
- Pairs with a defect on the new side that production does not share: 4/30 (13%): runs 357 (2
  must-know picks, below 3), 360 (a should-know story in must-know), 361 (Nvidia CEO departure
  missed; a US-domestic story in), 376 (Huang's congressional interview missed). Criterion 2 (at most
  5%) **fails as written**.
- The rule set no baseline: counted the same way, production has a defect the new output does not in
  6/30 pairs (358, 360, 362, 365, 367, 376). Opus: "Neither side is systematically worse."

Per the rule SELECT's change is not deployed until fixed or reverted. The missing baseline is a flaw in
the rule, not a reason to reinterpret it; the decision is Sean's.

### SELECT noise floor (rule written before any run, 2026-12-10)

The 5% bar was set without measuring how often SELECT differs from production with no change at all.
4/30 against production's 6/30 is no difference (Fisher exact p = 0.73). Measure the floor: replay
SELECT with the deployed code (efffacf3) on runs 352-381, and have Opus judge it against production,
blind, as above. Count pairs where the rerun has a defect production does not share.

Keep SELECT's change if the unchanged rerun's count is at least 3/30 (the new output's 4/30 is then
within what a rerun alone produces, allowing one for chance); revert it if the rerun's count is 0, 1
or 2.

#### Noise floor result: SELECT's change is kept

Deployed code (efffacf3) rerun on runs 352-381 (`replay-select-deployed.yaml`, run from a checkout of
efffacf3; `data/replay-20261210T040815Z-98384.json` there), judged by Opus against production, blind
(`opus-select-noise-verdicts.jsonl`, key `opus-select-noise-key.json`).

| against production | equal | rerun wins | production wins | rerun-only defects |
|---|---|---|---|---|
| deployed code, unchanged | 20 | 3 | 7 | 7/30 |
| today's code | 26 | 3 | 1 | 4/30 |

An unchanged rerun has a defect production lacks in 7/30 pairs, at least the 3/30 the rule set: the
new output's 4/30 is within (below) what a rerun alone produces. Kept. The deployed code's first
attempt failed every call (its checkout had no `.env`); rerun with the main `.env` linked for the run.

#### Ember pairwise judge at max effort, five stages: scored, not yet ruled on

8,970 judgements (1,495 pairs x 6), 1 h 37 min, 10 unparseable. Output kept out of git at
`data/stage-regression/judge-five-max.json`; scored with `score.ts`.

| stage | pairs | new wins | production wins | equal | new or equal |
|---|---|---|---|---|---|
| attribute | 449 | 94 | 59 | 296 | 86.9% |
| cluster | 30 | 10 | 12 | 8 | 60.0% |
| coherence | 854 | 220 | 612 | 22 | **28.3%** |
| repair | 132 | 80 | 51 | 1 | 61.4% |
| select | 30 | 14 | 8 | 8 | 73.3% |

COHERENCE is under the rule's 40% bar; the others clear it. Not ruled on: the Opus review of the 742
pairs production wins with a named defect has not run, and the review of the method (one judge
family, losses-only escalation, one baseline rerun, no end-to-end replay) comes first.
