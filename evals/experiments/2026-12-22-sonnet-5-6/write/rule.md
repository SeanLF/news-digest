# WRITE on Sonnet 5.6 against 5.5: the rule (written 2026-12-22, before any output of this run exists)

Question: does Sonnet 5.6 write a story as well as 5.5, and does a shorter prompt help or hurt it?

## Arms

Runs 382-393, two stories a run (24 stories, 5 of them must_know), the same stories in every arm: the replay picks them by
a hash of run and story number.

| arm | model and effort | prompt |
|---|---|---|
| write-55-a, write-55-b | 5.5 as shipped, twice: the control and the noise floor | today's |
| write-56-medium | 5.6, medium | today's |
| write-56-high | 5.6, high | today's |
| write-56-medium-lean | 5.6, medium | `agents-lean/write.md`, 816 words against 2,085 |

## Judge

Opus 5.5, no tools, one pair per call, both orders, never told what wrote either version. It gets the writer's
`articles_1.csv` and `article_fulltext.json` for that story, byte for byte except braces. It lists each version's
unsupported claims and missing key facts, then picks one or says "same".

Pairs per story: 5.5 against 5.5; each 5.6 arm against both 5.5 drafts; lean against 56-medium. Eight pairs, both orders.

## Calibration, first

60 production drafts from runs 362-381 that COHERENCE passed: 20 pairs of identical texts, 20 with one planted unsupported
claim, 20 with one key fact deleted. The damaged side alternates. The judge is used only if it gets at least 18 of 20 of each:
"same" for identical; the clean version preferred and the claim named; the full version preferred and an omission listed.
Under 18 on identical pairs or claims: stop, no verdict. Under 18 on deleted facts: rule 2 is not used. promptfoo marks the
run failed on any miss; `tally.py calibrate` decides.

## What counts

- A version has an unsupported claim (or a missing key fact) when more than half of the judge's readings of it list one.
  "Contradicted" counts as unsupported. "Uncited" (an article says it, but not a cited one) is reported, not gated.
- A pair is won only when both orders pick the same version. Anything else is no win.
- An arm's net is its wins minus losses, averaged over the two 5.5 drafts.
- Chance is the larger of the 5.5-against-5.5 net and the square root of the number of pairs decided there.

## An arm passes if all three hold

1. **Unsupported claims, the most serious defect: in no more stories than the worse of the two 5.5 drafts.** No allowance,
   and no number of won pairs makes up for one story over.
2. Missing key facts: in at most 2 stories more than the worse 5.5 draft.
3. Net not below minus chance.

It is **better** than 5.5 if it passes and its net is above chance. Otherwise a pass means "no worse on this test".

The lean arm must also hold against 56-medium, which has the same model and effort, so that comparison is the prompt's
effect alone: unsupported claims in no more stories, key facts missing in at most 2 more, net not below minus chance. One
story over on unsupported claims, against either, fails it.

Before rule 1 is final, the lead reads every text in `claims.jsonl` against its articles; the arm is not named. If no
listed claim stands, its id goes in a file and `tally.py judge ... --refuted ids.txt` drops it, whichever arm it came from.
Both counts are reported. Reading can only remove a flag.

A failed WRITE call in a 5.6 arm that neither 5.5 arm has stops that arm until the cause is known. Stories without all
five drafts are left out of every count.

## What follows

- An arm that is better: propose it. If medium and high both are, medium, unless high wins on rule 1.
- Only "no worse": no reason to change the model, since 5.6 cost slightly more than 5.5 in the screen.
- Lean no worse than 56-medium: worth its own test on 5.5, which is what ships. This run does not test that.

## What this cannot show

- Small differences. By simulation with 24 stories, an arm no different from 5.5 fails rule 1 about one time in four, and
  one with twice 5.5's rate of unsupported claims is still passed 48%, 33% or 14% of the time (5.5 at 5%, 10%, 20%).
  With 60% of pairs decided, an arm losing 65% of the decided ones fails rule 3 only half the time. A fail or a pass near
  the line is weak evidence.
- 5.6's own rerun noise: each 5.6 arm runs once, and the floor is 5.5's.
- `why_it_matters` and `reporting_varies` with any confidence: 5 must_know stories.
- Whether a headline repeats a recent one, or leads with another story's fact: the judge does not see those files.
- What reaches readers: COHERENCE and REPAIR run after WRITE and may remove a bad claim, or drop the story.
- What readers prefer. The judge is one Claude model judging two others, and may share their taste.
- The planted claims are concrete added details, easier to catch than a shifted cause or a stronger quantifier.
- Runs 390 and 392 were in the screen, which looked at completion, cost and time only.

## What the lean prompt drops

Repeated or restating another rule:
- the second and third statements of the citation rule (Rules, "Citation self-check", the why_it_matters self-check): one check remains;
- the anti-overstatement list's separate entries for precision, quantifiers and durations: one rule, one example;
- "do not fabricate", said again under summaries, headlines and continuing stories;
- the stale-knowledge rule's second statement, with its cases (past administrations marked as past, naming a government as
  the articles do): the rule that such facts come from the articles remains;
- "never drop, skip, shorten or demote" for a repeated headline: one sentence;
- how the CSV and full text relate, the 1,500-character limit, "every id must exist in the CSV", the file formats.

Examples: two of three `why_it_matters` examples, the filler example and its rewrite, most of the banned words, the tariff,
Paris, tenure and helipad examples.

Procedure: the list of significance verbs to strip from `why_it_matters` (now: if it only says the news is important,
rewrite it), the numbered steps, "use Read and Grep", capitals and bold.

Changed, not only shortened:
- added: where articles disagree on a fact, show it or say whose claim it is (today's prompt has only `reporting_varies`);
- "no article ids in text" now covers every field, not only `reporting_varies`;
- added: who the reader is and what a good story does for them.
