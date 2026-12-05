import { ScheduleAlreadyRunning, ScheduleOverlapPolicy, type Client } from "@temporalio/client";
import { WorkflowIdConflictPolicy, WorkflowIdReusePolicy } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { ensureSchedule, parseStartArgs, runAt, SCHEDULE_ID, scheduleOptions, startOptions } from "./client.ts";
import { temporalNamespace } from "./temporal-names.ts";
import { WORKFLOW_RUN_TIMEOUT } from "./workflow/digest.workflow.ts";

describe("startOptions", () => {
  it("a normal day rejects duplicates while running and after completion", () => {
    const o = startOptions("2026-09-21", {});
    expect(o.workflowId).toBe("digest-2026-09-21");
    expect(o.workflowIdConflictPolicy).toBe(WorkflowIdConflictPolicy.FAIL);
    expect(o.workflowIdReusePolicy).toBe(WorkflowIdReusePolicy.REJECT_DUPLICATE);
    expect(o.workflowRunTimeout).toBe("4 hours");
    expect(o.args).toEqual([{ runDate: "2026-09-21" }]);
  });
  it("a resume without force may also reuse a completed day's id", () => {
    expect(startOptions("2026-09-21", { resumeRun: 303 }).workflowIdReusePolicy).toBe(
      WorkflowIdReusePolicy.ALLOW_DUPLICATE,
    );
  });
  it("a forced re-run may reuse the id of a completed run, never a running one", () => {
    const o = startOptions("2026-09-21", { force: true, resumeRun: 303 });
    expect(o.workflowIdReusePolicy).toBe(WorkflowIdReusePolicy.ALLOW_DUPLICATE);
    expect(o.workflowIdConflictPolicy).toBe(WorkflowIdConflictPolicy.FAIL);
    expect(o.args).toEqual([{ runDate: "2026-09-21", force: true, resumeRun: 303 }]);
  });
  it("passes an article limit to the workflow, and nothing when there is none", () => {
    expect(startOptions("2026-09-21", { articleLimit: 40 }).args).toEqual([
      { runDate: "2026-09-21", articleLimit: 40 },
    ]);
  });
});

describe("mise run digest:start's arguments", () => {
  const today = "2026-09-24";
  it("with no date, starts today (UTC)", () => {
    expect(parseStartArgs([], today)).toEqual({ date: today, opts: { force: false } });
  });
  it("accepts today, and --force for a second run of it", () => {
    expect(parseStartArgs([today, "--force"], today)).toEqual({ date: today, opts: { force: true } });
    expect(parseStartArgs(["--force"], today)).toEqual({ date: today, opts: { force: true } });
  });
  it("refuses a new run for any other day, past or future, force or not", () => {
    expect(() => parseStartArgs(["2026-09-26"], today)).toThrow(/2026-09-24 .*not 2026-09-26/);
    expect(() => parseStartArgs(["2026-09-23", "--force"], today)).toThrow(/not 2026-09-23/);
  });
  it("a resume may name the day of the run it resumes", () => {
    expect(parseStartArgs(["2026-09-18", "--resume", "300"], today)).toEqual({
      date: "2026-09-18",
      opts: { force: false, resumeRun: 300 },
    });
  });
  it("--limit N caps the articles a run sees, for a cheap test run", () => {
    expect(parseStartArgs(["--force", "--limit", "40"], today)).toEqual({
      date: today,
      opts: { force: true, articleLimit: 40 },
    });
    expect(() => parseStartArgs(["--limit", "0"], today)).toThrow(/--limit/);
    expect(() => parseStartArgs(["--limit"], today)).toThrow(/--limit/);
  });
  it("refuses what is not a date or not a run number", () => {
    expect(() => parseStartArgs(["24-09-2026"], today)).toThrow(/YYYY-MM-DD/);
    expect(() => parseStartArgs([today, "--resume"], today)).toThrow(/--resume/);
    expect(() => parseStartArgs([today, "--resume", "x"], today)).toThrow(/--resume/);
    expect(() => parseStartArgs([today, "--frce"], today)).toThrow(/--frce/);
    expect(() => parseStartArgs(["--resume", "300"], today)).toThrow(/--resume needs the day/);
  });
});

describe("the daily run time", () => {
  it("is DIGEST_RUN_AT, HH:MM in UTC", () => {
    expect(runAt({ DIGEST_RUN_AT: "11:25" })).toEqual({ hour: 11, minute: 25 });
    expect(runAt({ DIGEST_RUN_AT: "00:05" })).toEqual({ hour: 0, minute: 5 });
  });
  it.each([undefined, "", "11", "24:00", "11:60", "1:25", "11:25 UTC"])("refuses DIGEST_RUN_AT=%s", (v) => {
    expect(() => runAt(v === undefined ? {} : { DIGEST_RUN_AT: v })).toThrow(/DIGEST_RUN_AT/);
  });
});

const AT = { hour: 6, minute: 5 };

describe("the daily schedule", () => {
  it("runs at the run time in UTC all year, skips overlap, catches up one day", () => {
    const o = scheduleOptions(AT);
    expect(o.scheduleId).toBe(SCHEDULE_ID);
    expect(o.spec.calendars).toEqual([AT]);
    expect(o.spec.timezone).toBe("UTC");
    expect(o.policies).toEqual({ overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: "1 day" });
  });
  it("is created paused: only the live-pipeline switch unpauses it", () => {
    expect(scheduleOptions(AT).state).toMatchObject({ paused: true });
  });
  it("a scheduled start has the same run budget as a manual one, which the hold and the deadline are cut to", () => {
    expect(scheduleOptions(AT).action).toMatchObject({ workflowRunTimeout: WORKFLOW_RUN_TIMEOUT });
    expect(startOptions("2026-09-21", {}).workflowRunTimeout).toBe(WORKFLOW_RUN_TIMEOUT);
  });
  it("ensureSchedule creates once and updates in place when the schedule already exists", async () => {
    const calls: string[] = [];
    let exists = false;
    const fake = {
      schedule: {
        create: () => {
          calls.push("create");
          if (exists) return Promise.reject(new ScheduleAlreadyRunning("exists", SCHEDULE_ID));
          exists = true;
          return Promise.resolve({});
        },
        getHandle: (id: string) => ({
          update: (fn: (prev: unknown) => unknown) => {
            calls.push(`update:${id}`);
            const next = fn({ state: { paused: false, note: "live pipeline: temporal" } }) as {
              spec: unknown;
              state: unknown;
            };
            expect(next.spec).toEqual(scheduleOptions(AT).spec);
            expect(next.state).toEqual({ paused: false, note: "live pipeline: temporal" });
            return Promise.resolve();
          },
        }),
      },
    } as unknown as Client;
    expect(await ensureSchedule(fake, AT)).toBe("created");
    expect(await ensureSchedule(fake, AT)).toBe("updated");
    expect(calls).toEqual(["create", "create", `update:${SCHEDULE_ID}`]);
  });
  it("ensureSchedule rethrows anything but already-running", async () => {
    const fake = { schedule: { create: () => Promise.reject(new Error("connection refused")) } } as unknown as Client;
    await expect(ensureSchedule(fake, AT)).rejects.toThrow(/connection refused/);
  });
});

describe("the Temporal namespace", () => {
  it("is TEMPORAL_NAMESPACE when set, so production runs in the repo's own namespace", () => {
    expect(temporalNamespace({ TEMPORAL_NAMESPACE: "news-digest" })).toBe("news-digest");
  });
  it("is the dev server's default otherwise", () => {
    expect(temporalNamespace({})).toBe("default");
  });
});
