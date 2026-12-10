# Prompt fixes #73 and #74 against the prompts before them (2026-12-09)

Question: do the prompt-hygiene commits (282eaf96..d34a27cf) change what SELECT, cluster-extract and
ATTRIBUTE produce on run 378, beyond the stages' own rep-to-rep noise?

Instrument: `mise run eval:replay` on run 378 (digest_clone of 2026-12-09), 5 reps per arm. Control arms
run the prompts at 8bf3d019 (`agents-control/`), new arms the prompts on main. Each call is scored by
`replay-assert.ts` against run 378's own artifact: select mustAgree / pickedAgree, cluster keeps /
adds, attribute identical / differs. WRITE and REPAIR have no replay mode, so their prompt changes are
not measured here.

## Decision rule (written before any run)

For each stage, the new arm passes if it has no failed call and its mean on the stage's main score
(select mustAgree, cluster keeps, attribute identical) is at least the control arm's lowest rep.
A stage that fails: its prompt commit is reverted before the next deploy.

## Results: all three stages pass ($3.20, 30 calls, 7.5 min)

`data/replay-20261209T235650Z-49746.json`. No call failed in any arm.

| stage | main score | control reps | control lowest | new reps | new mean |
|---|---|---|---|---|---|
| SELECT | mustAgree | 0.5, 0.5, 1, 1, 1 | 0.5 | 0.5, 0.5, 0.5, 1, 1 | 0.70 |
| cluster-extract | keeps | 0.879-0.952 | 0.879 | 0.919-0.940 | 0.933 |
| ATTRIBUTE | identical | 0.875-0.922 | 0.875 | 0.875-0.906 | 0.888 |

Not in the rule, reported: SELECT's pickedAgree (agreement with run 378 on every picked story) averages
0.46 on the new prompt against 0.60 on the control, with overlapping ranges (0.25-0.67 against
0.53-0.71). It is the score to watch after the next deploy; WRITE and REPAIR remain unmeasured.
