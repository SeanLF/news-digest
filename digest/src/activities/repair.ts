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
  repairKey,
  resolveRepairs,
  RepairedSchema,
  type Resolution,
  type ResolutionDoc,
} from "../contracts/repair.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { Pointer } from "../store/artifacts.ts";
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
    const existing = await store.find(runId, REPAIR_OUTPUT);
    if (existing && !force) {
      const prior = JSON.parse(await store.get(existing)) as ResolutionDoc;
      if (prior.input === input && prior.fault === undefined) return existing;
      await store.quarantine(runId, REPAIR_OUTPUT);
    }
    const write = (doc: ResolutionDoc) =>
      force
        ? store.replace(runId, REPAIR_OUTPUT, JSON.stringify(doc, null, 2))
        : store.put(runId, REPAIR_OUTPUT, JSON.stringify(doc, null, 2));
    const requests = buildRepairRequests(draft, CoherenceReportSchema.parse(JSON.parse(reportText)));
    if (!requests.length) return write({ input, results: [] });
    let applied: Resolution[] = [];
    try {
      const dir = mkdtempSync(join(tmpdir(), `repair-${runId}-`));
      let repaired: z.infer<typeof RepairedSchema>;
      try {
        const cited = await citedCorpus(store, runId, new Set(requests.flatMap((r) => r.article_ids)));
        for (const [n, text] of repairFiles(requests, cited)) writeFileSync(join(dir, n), text);
        const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "repair.md"), "utf8"));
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
      const byKey = new Map(toCheck.map((a) => [repairKey(a.article_ids), a.patched_fields]));
      const scoped: Draft = { must_know: [], should_know: [], preheader: "" };
      for (const tier of ["must_know", "should_know"] as const)
        for (const s of draft[tier]) {
          const p = byKey.get(repairKey(s.sources.map((x) => x.article_id)));
          if (p) scoped[tier].push({ ...s, ...p });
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
