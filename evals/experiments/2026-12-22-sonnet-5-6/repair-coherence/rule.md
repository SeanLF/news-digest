# REPAIR, and COHERENCE on real drafts: Sonnet 5.6 medium against 5.5 (rule written before any call, 2026-12-22)

The screen (`../results.md`) left both open: its two runs needed no repair, and the planted fixture is at its ceiling.

## What runs

| | arms | runs | unit judged |
|---|---|---|---|
| COHERENCE | 5.5, 5.5 again, 5.6 medium | 382-393 (12) | a field one arm flags and another does not |
| REPAIR | 5.5, 5.5 again, 5.6 medium | the last 30 with a repair call, 335-393 (43 stories) | a repaired story |

- Noise floor: the gap between the two 5.5 arms, which differ only by chance.
- REPAIR overrides `repair` alone. Its recheck reads `coherence.md`, so it stays on 5.5 in every arm and the arms differ in
  one thing. The recheck's verdict is reported, not used: it is the older model marking the newer one's work.
- Judge: claude-opus-5-5, no tools, 3 answers a case, majority. It gets the text, the objection and the articles the stage was
  given, never the arm (`*-key.jsonl` holds that). Identical repairs are judged once.
- COHERENCE: a disputed field is a real error if the judge upholds any arm's objection to it. An arm that did not flag it has a
  missed error. If none is upheld, every arm that flagged it has a false drop. Fields all arms flag are counted, not judged.
- REPAIR: a story has a defect if the fault is not fixed, an unsupported claim is added, a supported fact is lost, or the code
  rejects the patch.
- A run where any arm's replay fails leaves all arms, and the failure is listed.

## Calibration, first

27 passages from runs 366-381 (none used above), each with a hand-written fault (number, date, entity, speaker, cause, scope,
overstatement) and a false objection to the untouched text. COHERENCE: 27 objections that are right, 27 that are wrong.
REPAIR: 27 clean repairs, and 9 each not fixed, with an added claim, with a lost fact. One answer a case.
A judge is used only if it gets at least 90% of each half. If not, stop: that stage is not decided here.

## Decision, per stage

Two counts each. COHERENCE: missed errors, false drops. REPAIR: stories with a defect, stories with an added unsupported claim.
Allowance = the gap between the two 5.5 arms, at least 2. For each count, 5.6 is:
- **no worse**: at or below the higher 5.5 arm (**better**: below the lower one by more than the allowance);
- **unclear**: above the higher 5.5 arm by no more than the allowance;
- **worse**: above it by more.

PASS: neither count is worse or unclear. FAIL: either is worse, or a 5.6 replay call fails. UNCLEAR: the rest.
PASS allows the swap for that stage. FAIL keeps 5.5. UNCLEAR keeps 5.5 unless a second 5.6 replay, judged the same way, passes.
`tally.ts` applies this, and gives no decision while a case has fewer than 3 answers.

## What this cannot show

- Errors that no arm flags. "Missed" means missed relative to the other arms.
- Small differences. With 43 stories and 12 runs, a few cases either way is noise, and one 5.5 pair is a rough floor: if the
  two 5.5 arms are far apart, the test is weak and a PASS says little.
- Subtle judgement calls. The calibration faults are clear ones; a trusted judge can still be wrong on borderline objections.
- The judge is a Claude model too, and sees each objection's wording, which may persuade it.
- REPAIR sees faults that 5.5 (or an earlier prompt) flagged, not those 5.6 would flag. Both stages swapped together, with 5.6
  doing the recheck, is not tested.
- Whether the COHERENCE prompt change scored at 28% on 2026-12-10 was a loss: every arm here has today's prompt.
