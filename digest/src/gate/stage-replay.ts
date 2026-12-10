import { readFileSync } from "node:fs";
import { join } from "node:path";
import { attributeActivity } from "../activities/attribute.ts";
import { clusterActivities, loadArticles } from "../activities/cluster.ts";
import { prepareActivity } from "../activities/prepare.ts";
import type { ExtractBatch, ThreadsReport } from "../activities/index.ts";
import { coherenceActivity, draftFrom } from "../activities/coherence.ts";
import { repairActivity } from "../activities/repair.ts";
import { selectActivity } from "../activities/select.ts";
import { THREAD_INSTALLMENTS, threadsActivities, threadsConfigFrom } from "../activities/threads.ts";
import { draftName, writeActivities } from "../activities/write.ts";
import { storyIdOf, type StoryPlan } from "../contracts/plan.ts";
import { SELECT_REQUIRED as SELECT_INPUTS } from "../render/model/select.ts";
import { CoherenceReportSchema, type Claim } from "../contracts/coherence.ts";
import { buildRepairRequests, type RepairRequest, type ResolutionDoc } from "../contracts/repair.ts";
import { tagStoredOutputs } from "./story-match.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { ArtifactStore, sha256, type Pointer } from "../store/artifacts.ts";
import { openDb } from "../store/db.ts";
import type { SdkQuery } from "../runner/run-stage.ts";
import type { UsageRow } from "../store/usage.ts";
import { MODEL_FANOUT_LIMIT, mapBounded } from "../workflow/bounded.ts";
import { MODEL_MAX_ATTEMPTS } from "../workflow/policy.ts";

export const MODES = ["cluster", "select", "coherence", "attribute", "repair", "write", "threads"] as const;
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
  write: {
    timeoutMs: 45 * MIN,
    perCall: true,
    onFailure: `retried up to ${MODEL_MAX_ATTEMPTS} attempts (5, then 10 min apart), then the run fails`,
  },
  threads: { timeoutMs: 15 * MIN, perCall: true, onFailure: "the issue ships without thread context" },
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
  write?: WriteContext;
  assemble?: () => Promise<unknown>;
}

type WriteStoryOut = { story_id: string; draft: unknown };
interface WriteContext {
  reference: { stories: WriteStoryOut[] };
  context: Record<string, { article_ids: string[] }>;
}
const pickPlans = (plans: StoryPlan[], run: number, count: number): StoryPlan[] =>
  plans.toSorted((a, b) => (sha256(`${run}:${a.index}`) < sha256(`${run}:${b.index}`) ? -1 : 1)).slice(0, count);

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
  reference?: unknown;
  context?: Record<string, { article_ids: string[] }>;
}

export async function replay(
  mode: Mode,
  store: ArtifactStore,
  run: number,
  agentsDir: string,
  test: { query?: SdkQuery; timeoutMs?: number; from?: From; stories?: number; dbUrl?: string } = {},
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
    ...(test.dbUrl ? { dbUrl: test.dbUrl } : {}),
  };
  const prepared = await prepare(mode, deps, store, run, usage, {
    ...(test.from ? { from: test.from } : {}),
    ...(test.stories !== undefined ? { stories: test.stories } : {}),
  });
  let out: Pointer;
  try {
    out = await prepared.stage();
  } catch (e) {
    return {
      artifact: null,
      usage,
      failure: { error: String(e), prodOnFailure: onFailure },
      ...(prepared.repair ? { request: prepared.repair.requests, stories: storyDetails(prepared.repair, []) } : {}),
      ...(prepared.write ? { reference: prepared.write.reference, context: prepared.write.context } : {}),
    };
  }
  const artifact: unknown = prepared.assemble ? await prepared.assemble() : JSON.parse(await store.get(out));
  return {
    artifact,
    usage,
    ...(prepared.write ? { reference: prepared.write.reference, context: prepared.write.context } : {}),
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
  dbUrl?: string;
};

const AGENT_FILE: Record<Mode, string> = {
  cluster: "cluster-extract.md",
  select: "select.md",
  coherence: "coherence.md",
  attribute: "attribute.md",
  repair: "repair.md",
  write: "write.md",
  threads: "thread-link.md",
};

async function prepare(
  mode: Mode,
  deps: Deps,
  store: ArtifactStore,
  run: number,
  usage: Usage,
  opts: { from?: From; stories?: number } = {},
): Promise<Prepared> {
  const from = opts.from;
  for (const f of mode === "threads"
    ? ["thread-link.md", "thread-synthesis.md", "thread-audit.md"]
    : [AGENT_FILE[mode]])
    parseAgentSpec(readFileSync(join(deps.agentsDir, f), "utf8"));
  if (opts.from && mode !== "select")
    throw new Error(`a replay from ${opts.from.stage} is a SELECT replay, not ${mode}`);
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
  if (mode === "write") {
    const selected = await need(store, run, "selected.json");
    const clusters = await need(store, run, "clusters.json");
    const w = writeActivities(deps);
    const { plans } = await w.planStories(run, selected, clusters);
    const picked = pickPlans(plans, run, opts.stories ?? 2);
    const referenceStories = await Promise.all(
      picked.map(async (p): Promise<WriteStoryOut> => {
        const draft = JSON.parse(await store.get(await need(store, run, draftName(p.index)))) as { story?: unknown };
        if (!draft.story || typeof draft.story !== "object")
          throw new Error(`run ${run} has no usable ${draftName(p.index)} to compare against`);
        return { story_id: storyIdOf(p), draft };
      }),
    );
    const context = Object.fromEntries(picked.map((p) => [storyIdOf(p), { article_ids: p.storyIds }]));
    const written: WriteStoryOut[] = [];
    return {
      write: { reference: { stories: referenceStories }, context },
      assemble: async () => ({ stories: written }),
      stage: async () => {
        const settled = await mapBounded(picked, MODEL_FANOUT_LIMIT, (p) =>
          w.writeStory(run, p, selected, undefined, true),
        );
        for (const [i, s] of settled.entries()) {
          if (s.status === "rejected") throw s.reason;
          written.push({ story_id: storyIdOf(picked[i]!), draft: JSON.parse(await store.get(s.value)) });
        }
        return (await store.find(run, draftName(picked[0]!.index)))!;
      },
    };
  }
  if (mode === "threads") {
    for (const name of [
      "selected.json",
      "clusters.json",
      "thread_assignments.json",
      "thread_links.json",
      THREAD_INSTALLMENTS,
    ])
      await need(store, run, name);
    if (!Array.isArray(JSON.parse(await store.content(run, THREAD_INSTALLMENTS))))
      throw new Error(`run ${run} has no usable ${THREAD_INSTALLMENTS} to compare against`);
    if (!deps.dbUrl) throw new Error(`run ${run} threads replay needs the scratch database url`);
    await openDb(deps.dbUrl).tx(async (t) => {
      await t.run("DELETE FROM thread_question_resolutions WHERE resolved_run_id >= $1", [run]);
      await t.run("DELETE FROM thread_questions WHERE raised_run_id >= $1", [run]);
      await t.run("DELETE FROM thread_updates WHERE run_id >= $1", [run]);
    }, `replay threads ${run}`);
    const acts = threadsActivities({
      ...deps,
      dbUrl: deps.dbUrl,
      config: threadsConfigFrom({ ...process.env, THREADS_ENABLED: "true", THREAD_LATEBIND: "true" }),
      maxAttempts: MODEL_MAX_ATTEMPTS,
    });
    return {
      stage: async () => {
        const report: ThreadsReport = { outcomes: [], failures: [] };
        const { plans } = await acts.threadsLink(run, true);
        const settled = await mapBounded(plans, MODEL_FANOUT_LIMIT, (p) => acts.threadSynthesis(run, p));
        settled.forEach((s, i) => {
          if (s.status === "fulfilled") report.outcomes.push(s.value);
          else report.failures.push({ threadId: plans[i]!.threadId, error: String(s.reason) });
        });
        await acts.threadsFinish(run, report);
        return need(store, run, THREAD_INSTALLMENTS);
      },
    };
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
