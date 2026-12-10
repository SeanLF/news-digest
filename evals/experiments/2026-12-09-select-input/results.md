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

## Results

(pending)
