import type { Duration } from "@temporalio/common";
import type { Pointer } from "../store/artifacts.ts";
import { threadsPhase } from "./threads.ts";

export async function ThreadsPhaseProbe(runId: number, bound: Duration): Promise<Pointer> {
  return threadsPhase(runId, false, bound);
}
