# Are story threads on `main` as good as in production? (rule written before any call, 2026-12-22)

Production runs 00e7e9eb. On `main` synthesis and audit read each article's full text and answer through structured output; the
linker answers through structured output too, with the same prompt. Since 3e255b3c readers see a thread's facts only on its thread page.

## What runs

The threads phase (link, then synthesis and audit per linked thread, then finish) of runs 382-393, 12 issues, through each commit's own
activities (`provider.ts`). Every run starts from the threads as production had them that morning. Stored clusters, picks and full text.

| arm | code | models |
|---|---|---|
| main-a, main-b | this checkout | as shipped |
| prod-a, prod-b | 00e7e9eb | as shipped |

The two arms of a pair differ only by chance: the noise floor. **No Sonnet 5.6 arm**: link, synthesis and audit all run on
claude-haiku-5-5 in both commits, so no thread stage uses Sonnet. (`SONNET_TIMEOUT_MS` in threads.ts is only a name.)

A step gets production's 3 attempts, 30 and 60 s apart. `cases.ts` stops if an arm ran other thread code than its commit's, or if the
arms were given different stories or active threads.

## What is judged

Judge: claude-opus-5-5, no tools, structured output, 3 answers a case, majority, never told the arm.

- **Facts**: the first three of a day, which is all a thread page shows and all the next day's synthesis is given. One case holds
  every arm's facts for one thread and day, identical ones once, in an order that says nothing.
- **Links**: the judge sees the story, its articles and the active threads, and names the threads it continues. It never sees a link
  an arm made. Only stories the arms linked differently are judged: a link all four share cannot tell them apart.

## What counts as an error

A fact counts once, whatever is wrong with it:
- **unsupported**: no article it cites states it, or it is stronger than they are;
- **other story**: it belongs neither to the thread's story nor to the day's story as titled;
- **already known**: the thread's earlier days, as its page shows them, already said all of it.

A link error is a **wrong thread** (one the judge does not name) or a **missed thread** (a new thread where the judge names one that
no other story of that arm took that day). A wrong link is one link error; its facts are not counted against it again as another story's.

**Good facts** are the shown facts without an error. They are counted because an arm that says less makes fewer errors.

## Calibration, first

From runs 367-380, none of them in the test or the smoke run: 10 thread days with 33 planted faults (15 unsupported, 10 from another
story, 8 already known) among 25 clean facts, and 12 stories with a known answer (6 continue a thread, 6 continue none though a
similar thread is active). 3 answers, majority, as in the test. The judge is used only if it finds at least 14 of 15, 9 of 10 and 7 of
8, wrongly faults at most 2 of 25 clean facts, and gets at least 11 of 12 links exactly right. If not, stop: no decision here.

## Failed runs

A run fails for an arm when its linker or any thread's synthesis fails on every attempt. (An audit that fails open is not a failed
run: its unchecked facts are shipped and judged.) A failed run counts against its arm and leaves the counts of all four. A call that never
reached a model (login, network) is no result: replay it once; the second time it counts as failed. A result is never replaced.

## Decision

M and P are the sums of a pair of arms. Allowance = the larger gap within a pair, at least 5 fact errors, 3 link errors, 8 good facts.
Fact errors, link errors and good facts are each read as:
- **worse**: M is worse than P by more than twice the allowance;
- **unclear**: worse by more than the allowance, or a gap within a pair above three times its minimum (too noisy to say);
- **no worse**: the rest.

Failed runs, M less P: 2 or more is worse, 1 is unclear. More than 3 runs left out: the counts are unclear.

- **FAIL**: anything worse. `main`'s threads are not deployed until explained.
- **UNCLEAR**: nothing worse, something unclear. No decision; the same test on runs 354-365, on its own, is the next step.
- **PASS**: all no worse. It also says "fewer fact errors" when P exceeds M by more than twice the allowance.

`tally.py` applies this, and refuses while a case has fewer than 3 usable answers.

## The candidate `fix/thread-topic`, against main (added 2026-12-22, before any replay)

The branch gives synthesis the thread's headlines and today's headline, tells it to leave out facts of other stories, and no longer calls
a continuing thread's day its first. It is a second, separate question: everything above is decided without it, from its own files.

- **Arms** topic-a and topic-b: runs 382-393 from the branch's checkout, on its committed code. They are compared with the same main-a and
  main-b results as above.
- **Judged**: facts only, same judge, prompt, calibration and 3 answers, in cases of their own that hold main's and topic's facts. So main's
  facts are judged a second time, and no judge of main against production sees a fact of topic's.
- **Days**: only thread days that all four arms linked to the same story. Both commits have the same linker, so a day linked
  differently differs by chance. Links are not judged. `tally.py` prints how many days that leaves out.
- **Failed runs** as above, among these four arms: a failed topic run leaves main against production untouched.

M is now main's pair and T is topic's. Allowance = the larger gap within a pair, at least 2 facts of another story, 3 unsupported facts,
8 good facts. A fact with two faults counts under both. Each count is read as worse, unclear or no worse with the same limits as above;
failed runs, T less M, and runs left out too.

- **WORSE**: anything worse: more facts of another story, more unsupported ones, fewer good ones, or 2 more failed runs. Not merged.
- **UNCLEAR**: nothing worse, something unclear. No decision; runs 354-365 are the next step.
- **BETTER**: all no worse, and T has fewer facts of another story than M by more than twice the allowance. The change is worth merging.
- **NO WORSE**: the rest: no gain shown. With 4 or fewer such facts in main's pair, no gain can be shown.

BETTER says nothing about production: if main fails above, topic is not cleared by this.

### Topic, second set (written 2026-12-22, before its replays)

The first set came out UNCLEAR: facts of another story 43 to 4 (both arms summed), unsupported 10 to 16, good facts 267 to 290. So, as
said above, the same test on runs 354-365 (none of them used for calibration), on its own, with the same limits: `THREADS_FIRST_RUN=354`,
`THREADS_OUT=second`, `replay-second.yaml` in both checkouts, `judge-topic-second.yaml`. BETTER on this set: worth merging. Anything else: not merged as it is.
The two sets are not added together to reach a verdict.

## What this cannot show

- Small differences: with about 150 shown facts an arm, 10 errors between the pairs is within the rule's noise.
- Several days in a row. Each run starts from production's own history, so an error that breeds errors on later days is not seen.
- Links all four arms get wrong, facts the audit wrongly removed, and facts that all arms leave out.
- Two facts of one day that say the same thing, the order of facts, and those past the third.
- Open and resolved questions, which the thread page also shows ("Still watching"). Not judged.
- The judge reads facts of all arms side by side: a wrong number may stand out more there than alone, equally for every arm.
- The planted faults are clear ones, and the judge is a Claude model too. 12 issues from two weeks are one sample.
