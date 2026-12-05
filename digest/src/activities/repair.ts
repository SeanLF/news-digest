import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@temporalio/activity";
import { CancelledFailure } from "@temporalio/common";
import { z } from "zod";
import { CoherenceReportSchema } from "../contracts/coherence.ts";
import type { Draft } from "../contracts/draft.ts";
import {
  applyRepairs,
  buildRepairRequests,
  droppedAngles,
  resolveRepairs,
  RepairedSchema,
  type Resolution,
  type ResolutionDoc,
} from "../contracts/repair.ts";
import { stageInputKey } from "../runner/input-key.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { Pointer } from "../store/artifacts.ts";
import { reusable, storeOutput } from "../store/reuse.ts";
import { repairFiles } from "../render/model/repair.ts";
import { inputMessage } from "../render/model/message.ts";
import { citedCorpus } from "./cited.ts";
import { draftFrom, runChecker, type CoherenceDeps } from "./coherence.ts";

export const REPAIR_OUTPUT = "repair_resolution.json";
export interface RepairDeps extends CoherenceDeps {
  query?: SdkQuery;
  maxAttempts: number;
}
const currentAttempt = (): number => {
  try {
    return Context.current().info.attempt;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
};

export function repairActivity(deps: RepairDeps) {
  return async (runId: number, drafts: Pointer[], report: Pointer, force = false): Promise<Pointer> => {
    const { store } = deps;
    const draft = await draftFrom(store, drafts);
    const reportText = await store.get(report);
    const input = `${JSON.stringify(draft)}\n${reportText}`;
    const parsedReport = CoherenceReportSchema.parse(JSON.parse(reportText));
    const requests = buildRepairRequests(draft, parsedReport);
    const dropped = droppedAngles(draft, parsedReport);
    const cited = requests.length
      ? await citedCorpus(store, runId, new Set(requests.flatMap((r) => r.article_ids)))
      : [];
    const files = repairFiles(requests, cited);
    const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "repair.md"), "utf8"));
    const key = stageInputKey(spec, await store.runDate(runId), new Map(files), inputMessage("<input>"));
    const reused = await reusable(
      store,
      runId,
      REPAIR_OUTPUT,
      key,
      (text) => {
        const prior = JSON.parse(text) as ResolutionDoc;
        return prior.input === input && prior.fault === undefined;
      },
      force,
    );
    if (reused) return reused;
    const write = (doc: ResolutionDoc) =>
      storeOutput(
        store,
        runId,
        REPAIR_OUTPUT,
        JSON.stringify(dropped.length ? { ...doc, dropped_angles: dropped } : doc, null, 2),
        key,
        force,
      );
    if (!requests.length) return write({ input, results: [] });
    let applied: Resolution[] = [];
    try {
      const dir = mkdtempSync(join(tmpdir(), `repair-${runId}-`));
      let repaired: z.infer<typeof RepairedSchema>;
      try {
        for (const [n, text] of files) writeFileSync(join(dir, n), text);
        deps.heartbeat?.();
        const r = await runStage(
          spec,
          { userMessage: inputMessage(dir), inputDir: dir },
          {
            today: await store.runDate(runId),
            runId,
            record: { onUsage: deps.onUsage, stage: "repair", runId },
            accept: (out) => void RepairedSchema.parse(out.structured),
            outputSchema: z.toJSONSchema(RepairedSchema, { target: "draft-07" }),
            ...(deps.query ? { query: deps.query } : {}),
            ...(deps.heartbeat ? { heartbeat: deps.heartbeat } : {}),
            ...(deps.signal?.() ? { signal: deps.signal()! } : {}),
          },
        );
        repaired = RepairedSchema.parse(r.structured);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      applied = applyRepairs(requests, repaired);
      const toCheck = applied.filter((a) => a.status === "recheck_failed");
      if (!toCheck.length) return write({ input, results: applied });
      const byId = new Map(toCheck.map((a) => [a.story_id, a.patched_fields]));
      const scoped: Draft = { must_know: [], should_know: [], preheader: "" };
      for (const tier of ["must_know", "should_know"] as const)
        for (const s of draft[tier]) {
          const p = byId.get(s.story_id);
          if (p) {
            const { reporting_varies: _, ...rest } = s;
            scoped[tier].push({ ...rest, ...p });
          }
        }
      const checked = await runChecker(deps, runId, JSON.stringify(scoped, null, 2), { stage: "repair_recheck" });
      return write({ input, results: resolveRepairs(applied, checked.report, scoped), recheck: checked.report });
    } catch (e) {
      if (e instanceof CancelledFailure || deps.signal?.()?.aborted) throw e;
      if (currentAttempt() < deps.maxAttempts) throw e;
      return write({
        input,
        results: applied.map((a) => ({
          ...a,
          status: a.status === "repaired" ? "recheck_failed" : a.status,
          recheck_pass: false,
        })),
        fault: String(e).slice(0, 300),
      });
    }
  };
}
