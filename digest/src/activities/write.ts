import type { UsageRow } from "../store/usage.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApplicationFailure } from "@temporalio/common";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { BranchDraftSchema, checkBranch } from "../contracts/draft.ts";
import type { StoryPlan } from "../contracts/plan.ts";
import { SelectedSchema } from "../contracts/selected.ts";
import { log } from "../log.ts";
import { inputMessage } from "../render/model/message.ts";
import { type BudgetLine, WRITE_SHARED, writeFiles } from "../render/model/write.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { recordOperatorNote } from "./operator-note.ts";

export const WRITE_BRANCH_BUDGET_USD = 1.0;
export const draftName = (index: number) => `draft_s${String(index).padStart(2, "0")}.json`;

export function resolveClusterIndex(clusters: { article_ids: string[] }[], storyIds: string[]): number | undefined {
  const owner = new Map<string, number>();
  clusters.forEach((c, i) => c.article_ids.forEach((a) => owner.has(a) || owner.set(a, i)));
  const counts = new Map<number, number>();
  for (const a of new Set(storyIds)) {
    const h = owner.get(a);
    if (h !== undefined) counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  let best: number | undefined;
  for (const [h, n] of counts) if (best === undefined || n > (counts.get(best) ?? 0)) best = h;
  return best;
}

export function planStories(
  selectedJson: string,
  clustersJson: string,
  knownIds: ReadonlySet<string>,
): { plans: StoryPlan[]; dropped: { index: number; tier: string; reason: string }[] } {
  const selected = SelectedSchema.parse(JSON.parse(selectedJson));
  const clusters = (JSON.parse(clustersJson) as { clusters: { article_ids: string[] }[] }).clusters;
  const plans: StoryPlan[] = [];
  const dropped: { index: number; tier: string; reason: string }[] = [];
  let index = 0;
  for (const tier of ["must_know", "should_know"] as const)
    for (const pick of selected[tier]) {
      const byCitation = resolveClusterIndex(clusters, pick.article_ids);
      const resolved =
        byCitation ??
        (pick.cluster_index >= 0 && pick.cluster_index < clusters.length ? pick.cluster_index : undefined);
      const cluster = resolved !== undefined ? clusters[resolved]!.article_ids : [];
      const contextIds = [...new Set([...cluster, ...pick.article_ids])].filter((a) => knownIds.has(a));
      if (contextIds.length === 0) dropped.push({ index, tier, reason: "no article in this run's CSVs" });
      else
        plans.push({
          index,
          tier,
          storyIds: pick.article_ids,
          contextIds,
          ...(resolved !== undefined ? { clusterIndex: resolved } : {}),
        });
      index++;
    }
  return { plans, dropped };
}

export interface WriteDeps {
  signal?: () => AbortSignal | undefined;
  store: ArtifactStore;
  agentsDir: string;
  query?: SdkQuery;
  heartbeat?: () => void;
  onUsage?: (row: UsageRow) => void | Promise<void>;
  log?: (message: string) => void;
}

export const WRITE_BRANCHES = "write_branches.json";
export const ISSUE_BUDGET = "issue_budget.json";

async function runArticles(
  store: ArtifactStore,
  runId: number,
): Promise<{ ids: Set<string>; header: string[]; rows: Record<string, string>[] }> {
  const rows: Record<string, string>[] = [];
  let header: string[] = [];
  for (const name of (await store.names(runId)).filter((n) => /^articles_\d+\.csv$/.test(n))) {
    const text = await store.content(runId, name);
    const recs = parse<Record<string, string>>(text, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
    if (recs[0] && header.length === 0) header = Object.keys(recs[0]);
    rows.push(...recs);
  }
  return { ids: new Set(rows.map((r) => r["article_id"] ?? "").filter(Boolean)), header, rows };
}

export function writeActivities(deps: WriteDeps) {
  const { store } = deps;
  return {
    planStories: async (runId: number, selected: Pointer, clusters: Pointer): Promise<{ plans: StoryPlan[] }> => {
      const { ids } = await runArticles(store, runId);
      const clustersJson = await store.get(clusters);
      const { plans, dropped } = planStories(await store.get(selected), clustersJson, ids);
      await store.replace(runId, WRITE_BRANCHES, JSON.stringify({ dropped }));
      const labels = (JSON.parse(clustersJson) as { clusters: { story: string }[] }).clusters;
      await store.replace(
        runId,
        ISSUE_BUDGET,
        JSON.stringify(
          plans.map((p): BudgetLine => ({
            index: p.index,
            tier: p.tier,
            ...(p.clusterIndex !== undefined ? { cluster: p.clusterIndex } : {}),
            story: p.clusterIndex !== undefined ? (labels[p.clusterIndex]?.story ?? "") : "",
          })),
        ),
      );
      if (dropped.length) log.error({ stage: "write-plan", runId, dropped });
      for (const d of dropped)
        deps.log?.(`write s${String(d.index).padStart(2, "0")} DROPPED (${d.tier}): ${d.reason}`);
      if (plans.length === 0)
        throw ApplicationFailure.nonRetryable(
          `run ${runId}: no selected story has evidence to write from`,
          "NothingToWrite",
        );
      return { plans };
    },

    writeStory: async (
      runId: number,
      plan: StoryPlan,
      selected: Pointer,
      note?: string,
      force = false,
    ): Promise<Pointer> => {
      const name = draftName(plan.index);
      const existing = await store.find(runId, name);
      if (existing && !force) {
        const prior = JSON.parse(await store.get(existing)) as { plan?: StoryPlan };
        if (JSON.stringify(prior.plan) === JSON.stringify(plan)) return existing;
        await store.quarantine(runId, name);
      }
      const sel = SelectedSchema.parse(JSON.parse(await store.get(selected)));
      const { header, rows } = await runArticles(store, runId);
      const ft = await store.find(runId, "article_fulltext.json");
      const shared = new Map<string, string>();
      for (const f of WRITE_SHARED) {
        const p = await store.find(runId, f);
        if (p) shared.set(f, await store.get(p));
      }
      const budget = await store.find(runId, ISSUE_BUDGET);
      const files = writeFiles({
        selected: sel,
        plan,
        header,
        rows,
        ...(ft ? { fulltext: JSON.parse(await store.get(ft)) as Record<string, unknown> } : {}),
        shared,
        ...(budget ? { budget: JSON.parse(await store.get(budget)) as BudgetLine[] } : {}),
      });
      const dir = mkdtempSync(join(tmpdir(), `write-${runId}-s${plan.index}-`));
      try {
        for (const [file, text] of files) writeFileSync(join(dir, file), text);
        const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "write.md"), "utf8"));
        await recordOperatorNote(store, runId, "write", note);
        const message = inputMessage(dir, note);
        const written = (structured: unknown) => {
          const parsed = BranchDraftSchema.safeParse(structured);
          if (!parsed.success) throw new Error(`write s${plan.index}: output does not match the schema`);
          const { story, problems, set_aside } = checkBranch(parsed.data, plan);
          if (problems.length || !story) throw new Error(`write s${plan.index}: ${problems.join("; ")}`);
          return { story, set_aside };
        };
        deps.heartbeat?.();
        const r = await runStage(
          spec,
          { userMessage: message, inputDir: dir },
          {
            today: await store.runDate(runId),
            runId,
            record: { onUsage: deps.onUsage, stage: "write", runId, detail: { story: plan.index } },
            accept: (out) => void written(out.structured),
            outputSchema: z.toJSONSchema(BranchDraftSchema, { target: "draft-07" }),
            maxBudgetUsd: WRITE_BRANCH_BUDGET_USD,
            ...(deps.query ? { query: deps.query } : {}),
            ...(deps.heartbeat ? { heartbeat: deps.heartbeat } : {}),
            ...(deps.signal?.() ? { signal: deps.signal()! } : {}),
          },
        );
        deps.heartbeat?.();
        const { story, set_aside } = written(r.structured);
        if (set_aside)
          log.warn({
            stage: "write",
            runId,
            story: plan.index,
            warning: "the writer split its cluster; kept the story on SELECT's articles",
            set_aside,
          });
        const text = JSON.stringify({ plan, story }, null, 2);
        return force ? await store.replace(runId, name, text) : await store.put(runId, name, text);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
