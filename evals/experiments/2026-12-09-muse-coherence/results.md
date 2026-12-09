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

## Results

(pending)
