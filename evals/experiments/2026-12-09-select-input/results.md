# SELECT input: one cluster per line, no published column (#77, 2026-12-09)

Question: does giving SELECT `clusters.json` with one cluster per line (2,106 lines on run 378, more
than one Read returns) and its article CSVs without the unused `published` column keep its picks?

Instrument: `mise run eval:replay` on run 378, 5 reps, scored against run 378's own SELECT output by
`replay-assert.ts`. Control: the `select-new` arm of `2026-12-09-prompt-hygiene` (same prompt, same
run, today, main's input format): mustAgree 0.5, 0.5, 0.5, 1, 1; pickedAgree 0.25, 0.32, 0.50, 0.58,
0.67.

## Decision rule (written before any run)

Pass if no call fails, mean mustAgree >= 0.5 and mean pickedAgree >= 0.25 (the control's lowest reps).
Fail: the change is reverted before the next deploy.

## Results: fails, reverted ($0.70, 5 calls)

`data/replay-20261210T001920Z-25514.json`, at a526ed2d. No call failed.

| rep | mustAgree | pickedAgree |
|---|---|---|
| 0 | 0.20 | 0.26 |
| 1 | 0 | 0.10 |
| 2 | 0 | 0.04 |
| 3 | 0 | 0.12 |
| 4 | 0.50 | 0.67 |

Means 0.14 and 0.24 against 0.5 and 0.25: the rule fails and a526ed2d is reverted.

Why, from rep 0: SELECT's `article_ids` are right but its `cluster_index` is off by one on some picks
and not others (index 9 for the cluster at position 8, 23 for 22; 10 and 177 correct). One cluster
per line under an opening `{"clusters":[` line invites counting lines, and the replay scores agreement
on `cluster_index` (`replay-score.ts`). The next attempt is #77's own "later" item: give each cluster
an explicit id in the file and in SELECT's output, so nothing depends on counting.

## Second attempt: explicit cluster ids (rule written before any run)

SELECT's copy of clusters.json gives each cluster `"cluster_id": "C<n>"` (position + 1), one cluster
per line, and its article CSVs drop `published` (a526ed2d's change, re-applied). The model answers with
`cluster_id`; the activity maps it back and stores `selected.json` with `cluster_index` as today, so
the stored artifacts and every reader are unchanged. Same instrument, same control, same rule: pass if
no call fails, mean mustAgree >= 0.5 and mean pickedAgree >= 0.25; fail: reverted.

### Result: passes, kept (35e02d77; $0.86, 5 calls)

`data/replay-20261210T004205Z-47483.json`. No call failed.

| rep | mustAgree | pickedAgree |
|---|---|---|
| 0 | 0.75 | 0.72 |
| 1 | 0.50 | 0.61 |
| 2 | 1 | 0.58 |
| 3 | 0.50 | 0.76 |
| 4 | 1 | 0.61 |

Means 0.75 and 0.66 against 0.5 and 0.25 (and above today's control, 0.70 and 0.46). Explicit ids
remove the counting the first attempt invited; run 378's SELECT input is 1,141 lines instead of 2,951.

## Held-out runs (rule written before any run, 2026-12-10)

The second attempt was designed after seeing run 378 fail, and tested on run 378 again. To check it is
not fitted to that run: replay SELECT on runs 379, 380 and 381 (3 reps each, `holdout.yaml`). Same rule,
per run: no call fails, mean mustAgree >= 0.5, mean pickedAgree >= 0.25. If any run fails, #77 is
reopened and the change is reverted before any deploy.

### Result: passes on every held-out run ($1.39, 9 calls)

`data/replay-20261210T023902Z-26001.json`. No call failed.

| run | mustAgree (3 reps) | mean | pickedAgree (3 reps) | mean |
|---|---|---|---|---|
| 379 | 0.6, 0.6, 0.6 | 0.60 | 0.55, 0.50, 0.55 | 0.53 |
| 380 | 1, 1, 1 | 1.00 | 0.81, 0.81, 0.81 | 0.81 |
| 381 | 0.5, 0.75, 0.75 | 0.67 | 0.67, 0.72, 0.63 | 0.67 |

Every run clears 0.5 and 0.25; the change is kept.
