import { readFileSync } from "node:fs";
import { join } from "node:path";
import { attributeActivity } from "../activities/attribute.ts";
import { clusterActivities, loadArticles } from "../activities/cluster.ts";
import { prepareActivity } from "../activities/prepare.ts";
import type { ExtractBatch } from "../activities/index.ts";
import { coherenceActivity, draftFrom } from "../activities/coherence.ts";
import { repairActivity } from "../activities/repair.ts";
import { selectActivity } from "../activities/select.ts";
import { SELECT_REQUIRED as SELECT_INPUTS } from "../render/model/select.ts";
import { CoherenceReportSchema, type Claim } from "../contracts/coherence.ts";
import { buildRepairRequests, type RepairRequest, type ResolutionDoc } from "../contracts/repair.ts";
import { tagStoredOutputs } from "./story-match.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { ArtifactStore, type Pointer } from "../store/artifacts.ts";
import type { SdkQuery } from "../runner/run-stage.ts";
import type { UsageRow } from "../store/usage.ts";
import { MODEL_FANOUT_LIMIT, mapBounded } from "../workflow/bounded.ts";
import { MODEL_MAX_ATTEMPTS } from "../workflow/policy.ts";

export const MODES = ["cluster", "select", "coherence", "attribute", "repair"] as const;
export type Mode = (typeof MODES)[number];

const MIN = 60_000;
export const PROD_POLICY: Record<Mode, { timeoutMs: number; perCall: boolean; onFailure: string }> = {
  cluster: {
    timeoutMs: 45 * MIN,
    perCall: true,
    onFailure: `each batch retried up to ${MODEL_MAX_ATTEMPTS} attempts (5, then 10 min apart), then lost: the join falls back to titles`,
  },
  select: {
    timeoutMs: 45 * MIN,
    perCall: true,
    onFailure: `retried up to ${MODEL_MAX_ATTEMPTS} attempts (5, then 10 min apart), then the run parks for an operator`,
  },
  coherence: { timeoutMs: 45 * MIN, perCall: true, onFailure: "one attempt: the run parks for an operator" },
  attribute: { timeoutMs: 10 * MIN, perCall: false, onFailure: "one attempt: the issue ships without attribution" },
  repair: {
    timeoutMs: 45 * MIN,
    perCall: true,
    onFailure: `retried up to ${MODEL_MAX_ATTEMPTS} attempts (5, then 10 min apart), then the run parks for an operator`,
  },
};

export interface Usage {
  calls: number;
  costUsd: number;
  tokens: Record<string, number>;
  models: string[];
  efforts: string[];
  lostBatches: string[];
}

async function drafts(store: ArtifactStore, run: number): Promise<Pointer[]> {
  const names = (await store.names(run)).filter((n) => /^draft_s\d+\.json$/.test(n)).toSorted();
  return Promise.all(names.map(async (n) => (await store.find(run, n))!));
}

async function need(store: ArtifactStore, run: number, name: string): Promise<Pointer> {
  const p = await store.find(run, name);
  if (!p) throw new Error(`run ${run} has no ${name}`);
  return p;
}

export type From = { stage: "prepare"; dbUrl: string } | { stage: "cluster" };

export interface RepairStoryDetail {
  story_id: string;
  article_ids: string[];
  request: RepairRequest & { claims: Claim[] };
  before: RepairRequest["fields"];
  after: RepairRequest["fields"];
}

interface RepairContext {
  requests: RepairRequest[];
  claims: Record<string, Claim[]>;
}

interface Prepared {
  stage: () => Promise<Pointer>;
  repair?: RepairContext;
}

function storyDetails(ctx: RepairContext, results: ResolutionDoc["results"]): RepairStoryDetail[] {
  return ctx.requests.map((req) => {
    const res = results.find((r) => r.story_id === req.story_id);
    return {
      story_id: req.story_id,
      article_ids: req.article_ids,
      request: { ...req, claims: ctx.claims[req.story_id] ?? [] },
      before: { ...req.fields },
      after: { ...req.fields, ...res?.patched_fields },
    };
  });
}

export interface Replayed {
  artifact: unknown;
  usage: Usage;
  failure?: { error: string; prodOnFailure: string };
  request?: RepairRequest[];
  stories?: RepairStoryDetail[];
}

export async function replay(
  mode: Mode,
  store: ArtifactStore,
  run: number,
  agentsDir: string,
  test: { query?: SdkQuery; timeoutMs?: number; from?: From } = {},
): Promise<Replayed> {
  const usage: Usage = { calls: 0, costUsd: 0, tokens: {}, models: [], efforts: [], lostBatches: [] };
  const onUsage = (r: UsageRow) => {
    usage.calls++;
    usage.costUsd += r.costUsd;
    if (!usage.models.includes(r.model)) usage.models.push(r.model);
    if (!usage.efforts.includes(r.effort)) usage.efforts.push(r.effort);
    for (const [k, v] of Object.entries(r.tokens)) usage.tokens[k] = (usage.tokens[k] ?? 0) + v;
  };
  const { perCall, onFailure } = PROD_POLICY[mode];
  const timeoutMs = test.timeoutMs ?? PROD_POLICY[mode].timeoutMs;
  const whole = perCall ? undefined : AbortSignal.timeout(timeoutMs);
  const deps = {
    store,
    agentsDir,
    onUsage,
    signal: () => whole ?? AbortSignal.timeout(timeoutMs),
    ...(test.query ? { query: test.query } : {}),
  };
  const prepared = await prepare(mode, deps, store, run, usage, test.from);
  let out: Pointer;
  try {
    out = await prepared.stage();
  } catch (e) {
    return {
      artifact: null,
      usage,
      failure: { error: String(e), prodOnFailure: onFailure },
      ...(prepared.repair ? { request: prepared.repair.requests, stories: storyDetails(prepared.repair, []) } : {}),
    };
  }
  const artifact: unknown = JSON.parse(await store.get(out));
  return {
    artifact,
    usage,
    ...(prepared.repair
      ? {
          request: prepared.repair.requests,
          stories: storyDetails(prepared.repair, (artifact as ResolutionDoc).results ?? []),
        }
      : {}),
  };
}

async function recluster(
  c: ReturnType<typeof clusterActivities>,
  batches: ExtractBatch[],
  run: number,
  usage: Usage,
): Promise<Pointer> {
  const settled = await mapBounded(batches, MODEL_FANOUT_LIMIT, (b) => c.extractBatch(run, b, true));
  const tags = settled.map((r, i) => {
    if (r.status === "fulfilled") return r.value;
    usage.lostBatches.push(`b${batches[i]!.index}: ${String(r.reason)} (in a run: ${PROD_POLICY.cluster.onFailure})`);
    return null;
  });
  return c.joinClusters(run, tags, true);
}

type Deps = {
  store: ArtifactStore;
  agentsDir: string;
  onUsage: (r: UsageRow) => void;
  signal: () => AbortSignal;
  query?: SdkQuery;
};

const AGENT_FILE: Record<Mode, string> = {
  cluster: "cluster-extract.md",
  select: "select.md",
  coherence: "coherence.md",
  attribute: "attribute.md",
  repair: "repair.md",
};

async function prepare(
  mode: Mode,
  deps: Deps,
  store: ArtifactStore,
  run: number,
  usage: Usage,
  from?: From,
): Promise<Prepared> {
  parseAgentSpec(readFileSync(join(deps.agentsDir, AGENT_FILE[mode]), "utf8"));
  if (from && mode !== "select") throw new Error(`a replay from ${from.stage} is a SELECT replay, not ${mode}`);
  if (from?.stage === "prepare") {
    for (const name of (await store.names(run)).filter((n) => /^(articles_\d+\.csv|article_index\.json)$/.test(n)))
      await store.quarantine(run, name);
    await prepareActivity({ store, dbUrl: from.dbUrl })(run, [], true);
  }
  if ((await loadArticles(store, run)).length === 0) throw new Error(`run ${run} has no articles`);
  if (mode === "cluster") {
    const c = clusterActivities(deps);
    const { batches } = await c.planBatches(run);
    return { stage: () => recluster(c, batches, run, usage) };
  }
  if (mode === "select") {
    for (const name of SELECT_INPUTS) await need(store, run, name);
    const recap = await need(store, run, "recap.txt");
    if (from) {
      const c = clusterActivities(deps);
      const { batches } = await c.planBatches(run);
      return {
        stage: async () =>
          selectActivity(deps)(run, await recluster(c, batches, run, usage), recap, undefined, { force: true }),
      };
    }
    const clusters = await need(store, run, "clusters.json");
    JSON.parse(await store.get(clusters));
    return { stage: () => selectActivity(deps)(run, clusters, recap, undefined, { force: true }) };
  }
  const ds = await drafts(store, run);
  if (ds.length === 0) throw new Error(`run ${run} has no draft_sNN.json`);
  if (mode === "coherence") {
    const fulltext = await need(store, run, "article_fulltext.json");
    await draftFrom(store, ds);
    return { stage: () => coherenceActivity(deps)(run, ds, fulltext, undefined, true) };
  }
  const draft = await draftFrom(store, ds);
  const tagged = tagStoredOutputs(
    [...draft.must_know, ...draft.should_know],
    JSON.parse(await store.get(await need(store, run, "coherence_report.json"))) as { results: [] },
    JSON.parse(await store.get(await need(store, run, "repair_resolution.json"))) as { results: [] },
  );
  const parsedReport = CoherenceReportSchema.parse(tagged.report);
  const report = await store.replace(run, "coherence_report.json", JSON.stringify(tagged.report));
  const repair = await store.replace(run, "repair_resolution.json", JSON.stringify(tagged.resolution));
  if (mode === "repair") {
    const claims: Record<string, Claim[]> = {};
    for (const r of parsedReport.results)
      if (r.claims?.length) claims[r.story_id] = [...(claims[r.story_id] ?? []), ...r.claims];
    return {
      stage: () => repairActivity({ ...deps, maxAttempts: MODEL_MAX_ATTEMPTS })(run, ds, report, true),
      repair: { requests: buildRepairRequests(draft, parsedReport), claims },
    };
  }
  return { stage: () => attributeActivity(deps)(run, ds, report, repair, true) };
}
