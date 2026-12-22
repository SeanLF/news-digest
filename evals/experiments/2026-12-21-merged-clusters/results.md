# Clusters that merge two events: how often, and what would separate them (exploratory)

Run 394 put the Beirut port blast in the Hezbollah rally's cluster. The thread text no longer reaches the issue, but the
writer still folded a second event into 14 of 80 summaries (`2026-12-21-thread-body`).

## Labels

Opus 5.5 (promptfoo, on the plan, no tools) partitions each selected cluster's articles by event, from title and feed
summary, not told the cluster's label. Two reps. Two articles are "together" or "apart" only when both reps say so;
other pairs are left out, since they have more than one right answer. The core is the largest group.

## How it is read (written before any call)

- Control, first: 20 clusters given three articles from the nearest other cluster of the same run (planted), and 20 sets
  of articles sharing one `primary_event` phrase (clean). The labels are used if the planted three are kept out of the
  core in at least 17 of 20 and at least 17 of 20 clean sets stay whole.
- Runs with an odd id are for exploring; even runs are the holdout, scored once per finalist, by the lead only.
- A candidate is scored on two counts against the deployed join: intruders kept (apart pairs left in the core's cluster)
  and core lost (core articles cut off, which risks duplicate stories). Noise floor: the share of pairs on which the two
  reps disagree. A candidate is worth proposing only if, on the holdout, it removes at least half of the intruders and
  loses under 5% of core articles. Anything that changes production still goes through `eval:replay`.

## Calibration and labels (2026-12-22 UTC)

Planted 19/20, clean 17/20 (the ledger says fail because promptfoo fails a run on any miss; the rule was 17 of 20). 1,001
clusters labelled, 353 of 503 on odd runs hold an article outside the core; the reps disagree on 3.1% of pairs.

An adversarial reading of 70 of those articles (odd runs, one reader): 33 clearly another event, 32 arguable, 5 the same
story; in 14 the largest group was not the event the cluster is named for. So "70% mixed" overstates it: about 40% hold a
clearly foreign article, and about 5% of stories fold a second event in. The core-by-size label rewards evicting the
published story, so it is not used to choose what ships. A stricter join also risks two clusters for one story.

## SELECT leaves the strays out (rule written before the run)

SELECT is told to include ALL article ids of a cluster and never told a cluster can be mixed. The variant
(`agents-variant/select.md`, two rules changed) says so, and to leave out only the clearly different. It makes no new
cluster, so it cannot duplicate a story, and adds no call.

- Odd runs 353-381, today's prompt (control arm) against the variant, 3 reps. Every cluster picked by either arm is then
  labelled once, blind to the arm: Opus, 2 reps, each article "same", "arguable" or "different" from the event the cluster
  is named for; a label counts when both reps agree.
- Noise floor: the control arm's own rep-to-rep spread on each count, and its rep-to-rep overlap of picked clusters.
- Propose it if "different" articles passed on fall by at least half, "same" articles left out rise by no more than 5
  points, and the two arms overlap on picked clusters as much as the control's reps overlap with each other (within 5
  points). Then the even runs 352-380, once.

### Result: no

Control passed on 274, 254 and 252 clearly different articles over 15 issues, the variant 271, 251 and 228: not half.
"Same" articles left out 0.0-0.4%, picked-cluster overlap 66.7% against the control's own 66.1%. SELECT copies a cluster's
ids whole whatever the rule says. The holdout was not run. About 46% of picked stories carry a clearly different article.

## Haiku splitting a picked cluster: no

Same prompt as the labels. Odd runs 93.4% of intruders removed, 3.5% of core lost; even runs (holdout) 92.7% and 6.0%:
over the 5% bar.

## Haiku labels each article against the story's event, only "different" is dropped (rule written before the run)

One call per picked story, the labelling prompt above, one rep, on the clusters already labelled. Propose it if it drops at
least half of the articles both Opus reps call "different" and at most 2% of those they call "same"; then once on the even
runs' clusters. It shares the labeller's prompt, so agreement is an upper bound; a reading of its drops by hand decides.

### Result: passes both, but the test was wrong (see "Correction")

| Haiku drops, by the label both Opus reps give | odd runs, 344 clusters | even runs 360-392, 199 stories (holdout) |
|---|---|---|
| different | 328 of 397 (82.6%) | 219 of 261 (83.9%) |
| arguable | 15 of 196 | 18 of 171 |
| the reps disagree | 5 of 80 | 11 of 58 |
| same | 2 of 2,071 (0.1%) | 0 of 1,316 |

About $0.0012 a story, 2 cents an issue. One story of 543 lost every article (a "crypto market crash" cluster), so an empty
result must keep the cluster whole. Weakest where the cluster's name is narrower than the story: "Houthi threats against
Saudi Red Sea ports" lost several reports of the strike on Riyadh's tower.

What strays do downstream: in 157 labelled thread updates, 46 (29%) store a fact resting only on clearly different articles,
90 of 896 facts (10%). The writer folds a second event into about 5% of stories (two readings by hand).

## Reweighted join: passes, not proposed yet

Entities, keywords and `primary_event` weighted 1/1/1 with log term counts, cut at 0.80 (`reweighted.ts`), on the first
labels. Holdout: 60.3% of intruders removed, 2.9% of core lost (threshold 0.75 to 0.60 never met both bars). It changes
every cluster SELECT sees and in 5.8% of stories cuts off two or more core articles, which could run one event twice; that
needs a SELECT replay and a duplicates check. The trim cannot duplicate a story, since it only leaves articles out.

A second splitting pass after the join was being explored when the session ended; it has no result.

## Correction (2026-12-22 UTC): the trim is not proposed

The labels anchor on the cluster's name, and the published story is not always the event the cluster is named for. Against
what was published (414 stories), the Haiku trim drops at least one cited source in 49 (11.8%), most of them in 20 (4.8%) and
all of them in 7 (1.7%): the KMT story sits in a cluster named "PNG closes Taiwan office". "0 of 1,316 same dropped" only
says Haiku agrees with Opus under the same prompt and the same wrong anchor. The commit title of c6750811 overstates it.

The same anchor inflates the other counts made with these labels: 46% of picked stories with a different article, and 29%
of thread updates with a foreign fact. Neither is a measure of harm to a reader.

Thread pages, from 31 days of proxy logs: 7,200 views from clients that do not name themselves bots, but only 59, from 31
clients, by clients that also loaded a script or font. Scrapers explain most of the rest; cached assets make 59 a low count.
