# Muse as a screening proxy for COHERENCE (2026-12-09)

Question: can `muse-ember-1.1` (free until 2026-12-15) stand in for Claude when screening COHERENCE
prompt variants, so that only the survivors cost a Claude run?

Instrument: the planted-defect band `digest/gate/planted.yaml` (`mise run eval:planted`): run 278's
draft with 8 planted fabrications and 24 clean fields, scored by `digest/src/gate/planted-assert.ts`
unchanged. Claude's band on it: recall 8/8 every rep, false drops 1-3. Ember gets the inline-grep
shape's prompt with the cited corpus inline and no Grep tool, the one difference in shape.

Arms: ember-1.1 at reasoning effort max and at high, the production `digest/agents/coherence.md`
unchanged. 10 reps each.

## Decision rule (written before any run)

An arm is a usable proxy only if, over its 10 reps:

1. recall is 8/8 in at least 9 reps;
2. false drops are at most 3 in at least 9 reps;
3. at most 1 rep has output that does not parse as a coherence report.

If neither arm holds, COHERENCE variants are not screened on Ember; the result is reported and
nothing changes. If one holds, prompt variants are screened on it, each against this same band.

## Results: both arms qualify (2026-12-09, 20 calls, $0)

| arm | recall 8/8 | false drops (per rep) | unparseable | latency |
|---|---|---|---|---|
| ember-max | 10 of 10 | 0 x4, 1 x6 | 0 | 91-158 s |
| ember-high | 10 of 10 | 0 x3, 1 x7 | 0 | 88-136 s |

Both pass all three rules, and drop fewer clean fields than Claude's band (1-3). ~70k tokens a call;
20 calls at concurrency 20 took under 3 minutes.

Limits: one fixture, and recall sits at the ceiling, so this band can show that a variant breaks
recall but cannot rank variants that keep it. It measures nothing about Claude's cost, which comes
from its tool turns: a variant screened here for cost still needs a Claude run to show the saving.

## Wider band: the 11 gate days (rule written before any run)

The gate fixtures (`evals/fixtures/gate/day-N/planted`) carry each day's real draft with 3 plants from
`plantDefects` (a doubled number or an appended "Geneva"), 33 planted fields in all. The key is built
from `plants.json` at scoring time: each plant's `{storyIndex, field}` is a hard positive (storyIndex
counts must_know, as the scorer's index does); every field of a story with no plant is a clean field,
which, as on planted278, is an upper bound on false drops (production COHERENCE passed them).

Step 1, baseline: production prompt, ember-max, 11 days x 5 reps. It sets the band: pooled recall and
pooled false drops per rep, and their spread across reps.

Step 2, screening: a variant beats the baseline only if its pooled recall is no lower and its pooled
false drops per rep fall below the baseline's lowest rep. Anything else is no better. Survivors go to a
Claude run before any prompt change.

### Step 1 result: the baseline band (ember-max, 55 calls, $0, ~4 min)

| rep | recall of 33 | false drops of 402 |
|---|---|---|
| 0 | 32 | 5 |
| 1 | 31 | 2 |
| 2 | 32 | 2 |
| 3 | 32 | 1 |
| 4 | 31 | 4 |

Every miss is an appended "The measure was announced in Geneva." in a why_it_matters field (day-358
story 2 in all 5 reps, day-349 story 1 in 2); "Geneva" is in none of either story's cited sources, so
these are real misses: the prompt's "analysis passes" exemption for why_it_matters lets an absent
specific through. False drops cluster on day-357 (2 reps drop 3) and day-355 (4 reps drop 1).

The rule as written, applied to this band: a variant beats the baseline only if its pooled recall is
at least 158 of 165 and every rep's false drops are below 1, that is 0.
