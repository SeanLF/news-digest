---
title: An activity promise a Temporal workflow starts now and awaits later must be marked handled, or an early failure wedges the run
date: 2026-12-01
category: logic-errors
module: workflow
problem_type: logic_error
severity: high
applies_when:
  - starting an activity in a workflow and awaiting it after other awaits (fan-out, overlap)
  - a run sits "running" with "Failing workflow task ... Unhandled Promise rejection" in the worker log
tags: [temporal, workflow, unhandled-rejection, promise, replay, recap]
---

`DigestWorkflow` starts `recap` early and awaits it only at a later `Promise.all`, after planning
and extracting batches. When recap failed before that `Promise.all` was reached, the rejection had
no handler yet. Inside the workflow sandbox an unhandled rejection fails the workflow *task*, not
the workflow, and Temporal retries the task. Every replay hits the same event order, so the run
does not fail, alert or park. It sits retrying until its own deadline.

The fix is one line beside the promise: `p.catch(() => undefined)`. That marks it handled, and the
rejection still surfaces where the code awaits it. It adds no command, so running workflows replay
unchanged. `weeklyP` already had this guard; `recapP` was missed.

Whether it wedges depends on timing. A test where the failing activity loses the race to other work
can recover on replay, so it passes without the fix. The regression test that reproduces the wedge
makes the failure land before the next await returns (`digest.workflow.temporal.test.ts`, "a recap
that fails before the batches are planned").

Found by a local run on a dev database with no recent digests (commit c98363d2), where recap failed
at once for want of input.
