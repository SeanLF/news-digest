import { ScheduleNotFoundError, type Client } from "@temporalio/client";
import { describe, expect, it } from "vitest";
import { guard, runningDigests } from "./deploy-guard.js";

type Schedule = { paused?: boolean; next?: string } | "missing" | "down";

const listing = (
  runs: { workflowId: string; stuck?: boolean }[] | "down",
  seen: string[] = [],
  schedule: Schedule = {},
) =>
  ({
    schedule: {
      getHandle: () => ({
        describe: () => {
          if (schedule === "missing") return Promise.reject(new ScheduleNotFoundError("gone", "digest-daily"));
          if (schedule === "down") return Promise.reject(new Error("14 UNAVAILABLE"));
          return Promise.resolve({
            state: { paused: schedule.paused ?? false },
            info: { nextActionTimes: schedule.next ? [new Date(schedule.next)] : [] },
          });
        },
      }),
    },
    workflow: {
      list: ({ query }: { query: string }) => {
        if (runs === "down") throw new Error("14 UNAVAILABLE");
        seen.push(query);
        return (async function* () {
          for (const r of runs)
            yield {
              workflowId: r.workflowId,
              raw: { searchAttributes: { indexedFields: r.stuck ? { TemporalReportedProblems: {} } : {} } },
            };
        })();
      },
    },
  }) as unknown as Client;

describe("runningDigests", () => {
  it("asks for running DigestWorkflows and names a run whose workflow task keeps failing", async () => {
    const seen: string[] = [];
    expect(
      await runningDigests(
        listing([{ workflowId: "digest-2026-09-25" }, { workflowId: "digest-2026-09-24", stuck: true }], seen),
      ),
    ).toEqual(["digest-2026-09-25", "digest-2026-09-24 (stuck: its workflow task keeps failing)"]);
    expect(seen).toEqual(['WorkflowType="DigestWorkflow" AND ExecutionStatus="Running"']);
  });
});

describe("guard", () => {
  const now = new Date("2026-07-15T11:00:00Z");
  it("passes with nothing running and the next scheduled run 25 min or more away", async () => {
    expect(await guard(listing([], [], { next: "2026-07-15T11:25:00Z" }), now)).toEqual([]);
  });
  it("refuses when the schedule's next run starts within 25 min, and while a digest runs, naming both", async () => {
    expect(
      await guard(listing([{ workflowId: "digest-2026-07-15" }], [], { next: "2026-07-15T11:24:00Z" }), now),
    ).toEqual([
      "the schedule's next run starts at 11:24 UTC, within 25 min",
      "digest workflow(s) running: digest-2026-07-15",
    ]);
  });
  it("a paused or missing schedule starts no run, so it refuses nothing", async () => {
    expect(await guard(listing([], [], { paused: true, next: "2026-07-15T11:05:00Z" }), now)).toEqual([]);
    expect(await guard(listing([], [], "missing"), now)).toEqual([]);
  });
  it("refuses when the schedule or the running digests cannot be read, rather than guessing", async () => {
    expect(await guard(listing("down", [], "down"), now)).toEqual([
      "could not read the schedule: Error: 14 UNAVAILABLE",
      "could not list the running digest workflows: Error: 14 UNAVAILABLE",
    ]);
  });
});
