import { ScheduleNotFoundError, type Client } from "@temporalio/client";
import { SCHEDULE_ID } from "./client.js";

const LEAD_MINUTES = 25;

const hhmm = (d: Date): string => d.toISOString().slice(11, 16);

async function nextScheduledRun(client: Client): Promise<Date | undefined> {
  try {
    const d = await client.schedule.getHandle(SCHEDULE_ID).describe();
    return d.state.paused ? undefined : d.info.nextActionTimes[0];
  } catch (e) {
    if (e instanceof ScheduleNotFoundError) return undefined;
    throw e;
  }
}

export const RUNNING_DIGESTS_QUERY = 'WorkflowType="DigestWorkflow" AND ExecutionStatus="Running"';

export async function runningDigests(client: Client): Promise<string[]> {
  const ids: string[] = [];
  for await (const w of client.workflow.list({ query: RUNNING_DIGESTS_QUERY })) {
    const stuck = "TemporalReportedProblems" in (w.raw.searchAttributes?.indexedFields ?? {});
    ids.push(w.workflowId + (stuck ? " (stuck: its workflow task keeps failing)" : ""));
  }
  return ids;
}

export async function guard(client: Client, now = new Date()): Promise<string[]> {
  const problems: string[] = [];
  try {
    const next = await nextScheduledRun(client);
    if (next && next.getTime() - now.getTime() < LEAD_MINUTES * 60_000)
      problems.push(`the schedule's next run starts at ${hhmm(next)} UTC, within ${LEAD_MINUTES} min`);
  } catch (e) {
    problems.push(`could not read the schedule: ${String(e)}`);
  }
  try {
    const running = await runningDigests(client);
    if (running.length) problems.push(`digest workflow(s) running: ${running.join(", ")}`);
  } catch (e) {
    problems.push(`could not list the running digest workflows: ${String(e)}`);
  }
  return problems;
}
