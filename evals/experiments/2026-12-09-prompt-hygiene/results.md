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

## Results

(pending)
