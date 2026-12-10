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
