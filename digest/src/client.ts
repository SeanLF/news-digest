import {
  Client,
  Connection,
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleOptions,
  type WorkflowStartOptions,
} from "@temporalio/client";
import { WorkflowIdConflictPolicy, WorkflowIdReusePolicy } from "@temporalio/common";
import type { DigestInput } from "./activities/index.ts";
import { TASK_QUEUE, temporalNamespace } from "./temporal-names.ts";
import { DigestWorkflow, WORKFLOW_RUN_TIMEOUT, workflowIdFor } from "./workflow/digest.workflow.ts";

export type StartOpts = { resumeRun?: number; force?: boolean; articleLimit?: number };
export const SCHEDULE_ID = "digest-daily";
const DEFAULT_ADDRESS = "localhost:7233";

export function startOptions(runDate: string, opts: StartOpts): WorkflowStartOptions<typeof DigestWorkflow> {
  const input: DigestInput = {
    runDate,
    ...(opts.force ? { force: true } : {}),
    ...(opts.resumeRun !== undefined ? { resumeRun: opts.resumeRun } : {}),
    ...(opts.articleLimit !== undefined ? { articleLimit: opts.articleLimit } : {}),
  };
  return {
    taskQueue: TASK_QUEUE,
    workflowId: workflowIdFor(runDate),
    args: [input],
    workflowRunTimeout: WORKFLOW_RUN_TIMEOUT,
    workflowIdConflictPolicy: WorkflowIdConflictPolicy.FAIL,
    workflowIdReusePolicy:
      opts.force || opts.resumeRun !== undefined
        ? WorkflowIdReusePolicy.ALLOW_DUPLICATE
        : WorkflowIdReusePolicy.REJECT_DUPLICATE,
  };
}

export function parseStartArgs(
  argv: string[],
  today = new Date().toISOString().slice(0, 10),
): { date: string; opts: StartOpts & { force: boolean } } {
  let date: string | undefined;
  let force = false;
  let resumeRun: number | undefined;
  let articleLimit: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--force") force = true;
    else if (a === "--resume") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n <= 0) throw new Error("--resume takes a run number, e.g. --resume 300");
      resumeRun = n;
    } else if (a === "--limit") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n <= 0) throw new Error("--limit takes a number of articles, e.g. --limit 40");
      articleLimit = n;
    } else if (!a.startsWith("--") && date === undefined) date = a;
    else throw new Error(`unknown argument ${a}; usage: start [YYYY-MM-DD] [--force] [--resume N] [--limit N]`);
  }
  if (resumeRun !== undefined && date === undefined)
    throw new Error("--resume needs the day of the run it resumes, e.g. start 2026-09-18 --resume 300");
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${date} is not a YYYY-MM-DD date`);
  if (date !== undefined && date !== today && resumeRun === undefined)
    throw new Error(
      `a new run's issue is dated the day it starts, ${today} (UTC), not ${date}; start it today (with --force to run today again), or name a past day only with --resume N`,
    );
  return {
    date: date ?? today,
    opts: {
      force,
      ...(resumeRun !== undefined ? { resumeRun } : {}),
      ...(articleLimit !== undefined ? { articleLimit } : {}),
    },
  };
}

export type RunAt = { hour: number; minute: number };

export function runAt(env: Record<string, string | undefined> = process.env): RunAt {
  const v = env["DIGEST_RUN_AT"];
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v ?? "");
  if (!m)
    throw new Error(
      `DIGEST_RUN_AT is ${v === undefined ? "unset" : `'${v}'`}: set it to the daily run's UTC time, HH:MM`,
    );
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

export function scheduleOptions(at: RunAt = runAt()): ScheduleOptions {
  return {
    scheduleId: SCHEDULE_ID,
    spec: { calendars: [at], timezone: "UTC" },
    policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: "1 day" },
    state: { paused: true, note: "created paused; the live-pipeline switch unpauses it" },
    action: {
      type: "startWorkflow",
      workflowType: DigestWorkflow,
      taskQueue: TASK_QUEUE,
      workflowId: "digest-scheduled",
      args: [{ runDate: "" }],
      workflowRunTimeout: WORKFLOW_RUN_TIMEOUT,
    },
  };
}

export async function connect(address = process.env["TEMPORAL_ADDRESS"] ?? DEFAULT_ADDRESS): Promise<Client> {
  return new Client({ connection: await Connection.connect({ address }), namespace: temporalNamespace() });
}

export async function startDigest(client: Client, runDate: string, opts: StartOpts = {}) {
  return client.workflow.start(DigestWorkflow, startOptions(runDate, opts));
}

export async function ensureSchedule(client: Client, at: RunAt = runAt()): Promise<"created" | "updated"> {
  const options = scheduleOptions(at);
  try {
    await client.schedule.create(options);
    return "created";
  } catch (e) {
    if (!(e instanceof ScheduleAlreadyRunning)) throw e;
    await client.schedule.getHandle(SCHEDULE_ID).update((prev) => ({
      ...prev,
      spec: options.spec,
      action: options.action,
      ...(options.policies ? { policies: options.policies } : {}),
    }));
    return "updated";
  }
}
