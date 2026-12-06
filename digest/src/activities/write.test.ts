import { initMessage } from "../runner/fake-init.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SdkQuery } from "../runner/run-stage.ts";
import { checkBranch } from "../contracts/draft.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { articleIndexFor, freshDb } from "../store/test-db.ts";
import type { StoryPlan } from "./index.ts";
import { draftName, planStories, resolveClusterIndex, writeActivities } from "./write.ts";

const AGENTS = new URL("../../agents/", import.meta.url).pathname;
const clusters = {
  clusters: [
    { story: "a", article_ids: ["A1", "A2"] },
    { story: "b", article_ids: ["A3", "A4", "A5"] },
  ],
};

describe("planning", () => {
  it("resolves the cluster by the most distinct citations, earliest on a tie", async () => {
    expect(resolveClusterIndex(clusters.clusters, ["A3", "A4", "A1"])).toBe(1);
    expect(resolveClusterIndex(clusters.clusters, ["A1", "A3"])).toBe(0);
    expect(resolveClusterIndex(clusters.clusters, ["A99"])).toBeUndefined();
  });
  it("plans stories in SELECT's order with their cluster as evidence, and drops a story with none", async () => {
    const selected = {
      must_know: [{ cluster_index: 0, article_ids: ["A4"] }],
      should_know: [
        { cluster_index: 7, article_ids: ["A99"] },
        { cluster_index: 0, article_ids: ["A2"] },
      ],
    };
    const { plans, dropped } = planStories(
      JSON.stringify(selected),
      JSON.stringify(clusters),
      new Set(["A1", "A2", "A3", "A4", "A5"]),
    );
    expect(plans).toEqual([
      { index: 0, tier: "must_know", storyIds: ["A4"], contextIds: ["A3", "A4", "A5"], clusterIndex: 1 },
      { index: 2, tier: "should_know", storyIds: ["A2"], contextIds: ["A1", "A2"], clusterIndex: 0 },
    ]);
    expect(dropped).toEqual([{ index: 1, tier: "should_know", reason: "no article in this run's CSVs" }]);
  });
  it("falls back to SELECT's stated cluster when no citation has one", async () => {
    const selected = { must_know: [{ cluster_index: 1, article_ids: ["A7"] }], should_know: [] };
    const { plans } = planStories(
      JSON.stringify(selected),
      JSON.stringify(clusters),
      new Set(["A3", "A4", "A5", "A7"]),
    );
    expect(plans).toEqual([
      { index: 0, tier: "must_know", storyIds: ["A7"], contextIds: ["A3", "A4", "A5", "A7"], clusterIndex: 1 },
    ]);
  });
});

const plan: StoryPlan = { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1", "A2"], clusterIndex: 0 };
const story = { headline: "H", summary: "S", why_it_matters: "W", sources: [{ article_id: "A1" }] };

const angle = (article_id?: string) => ({
  source: "X",
  angle: "says y",
  bias: "b",
  ...(article_id ? { article_id } : {}),
});
describe("checkBranch", () => {
  it("accepts one story with its tier's fields and in-evidence citations", async () => {
    expect(checkBranch({ must_know: [story] }, plan)).toEqual({ story, problems: [] });
  });
  it("a brief loses why_it_matters; a must_know without one fails", async () => {
    expect(checkBranch({ should_know: [story] }, { ...plan, tier: "should_know" }).story).not.toHaveProperty(
      "why_it_matters",
    );
    expect(checkBranch({ must_know: [{ ...story, why_it_matters: " " }] }, plan).problems).toEqual([
      "missing why_it_matters",
    ]);
  });
  it("keeps the story built on SELECT's articles when the writer splits the cluster, and says it did", async () => {
    const other = { ...story, headline: "Other event", sources: [{ article_id: "A2" }] };
    expect(checkBranch({ must_know: [other, story] }, plan)).toEqual({ story, problems: [], set_aside: 1 });
    expect(checkBranch({ must_know: [other, { ...other, headline: "Third" }] }, plan).story?.headline).toBe(
      "Other event",
    );
  });
  it("drops an angle whose article the story does not cite, before any check sees it", async () => {
    const written = { ...story, reporting_varies: [angle("A1"), angle("A2"), angle()] };
    expect(checkBranch({ must_know: [written] }, plan).story?.reporting_varies).toEqual([angle("A1")]);
    expect(checkBranch({ must_know: [{ ...story, reporting_varies: [angle("A2")] }] }, plan).story).not.toHaveProperty(
      "reporting_varies",
    );
  });
  it("fails on no story, no sources, or a citation outside the evidence", async () => {
    expect(checkBranch({ must_know: [] }, plan).problems).toEqual(["expected a story, found none"]);
    expect(checkBranch({ must_know: [{ ...story, sources: [] }] }, plan).problems).toEqual(["no sources"]);
    expect(checkBranch({ must_know: [{ ...story, sources: [{ article_id: "A9" }] }] }, plan).problems).toEqual([
      "cites ids outside its evidence: A9",
    ]);
  });
});

async function setup(structured: unknown) {
  const store = new ArtifactStore(await freshDb([300]));
  const csv =
    'article_id,source_id,title,published,summary\nA1,hn,T1,2026-09-18,"Article URL: https://x.com/a"\nA2,bbc,T2,2026-09-18,S2\nA3,bbc,T3,2026-09-18,S3\n';
  await store.put(300, "articles_1.csv", csv);
  await store.put(300, "article_index.json", articleIndexFor(csv));
  await store.put(300, "clusters.json", JSON.stringify(clusters));
  await store.put(
    300,
    "article_fulltext.json",
    JSON.stringify({ A1: { text: "full one" }, A3: { text: "full three" } }),
  );
  await store.put(300, "recap.txt", "recap");
  const sel = await store.put(
    300,
    "selected.json",
    JSON.stringify({
      must_know: [{ cluster_index: 0, article_ids: ["A1"] }],
      should_know: [],
      not_covered_blurb: "Held back X.",
    }),
  );
  const seen: {
    n: number;
    options?: Options;
    files?: string[];
    csv?: string;
    ft?: string;
    selected?: string;
    budget?: string;
  } = { n: 0 };
  const q = (({ options }: { prompt: string; options?: Options }) => {
    seen.n++;
    if (options) seen.options = options;
    const d = options?.cwd ?? "";
    seen.files = readdirSync(d).toSorted();
    seen.csv = readFileSync(join(d, "articles_1.csv"), "utf8");
    seen.ft = readFileSync(join(d, "article_fulltext.json"), "utf8");
    seen.selected = readFileSync(join(d, "selected.json"), "utf8");
    if (existsSync(join(d, "issue_budget.txt"))) seen.budget = readFileSync(join(d, "issue_budget.txt"), "utf8");
    return (function* () {
      yield initMessage(options);
      yield {
        type: "result",
        subtype: "success",
        result: "",
        structured_output: structured,
        total_cost_usd: 0.3,
        usage: {},
        duration_ms: 5,
        is_error: false,
        num_turns: 6,
        session_id: "s",
      } as unknown as SDKMessage;
    })();
  }) as unknown as SdkQuery;
  return { store, sel, seen, acts: writeActivities({ store, agentsDir: AGENTS, query: q }) };
}
describe("planStories activity", () => {
  it("records the stories it could not plan in write_branches.json, which the post-run invariants read", async () => {
    const { store, sel } = await setup({ must_know: [story] });
    const lines: string[] = [];
    const acts = writeActivities({ store, agentsDir: AGENTS, log: (m) => lines.push(m) });
    const clustersPtr = (await store.find(300, "clusters.json"))!;
    await acts.planStories(300, sel, clustersPtr);
    expect(JSON.parse(await store.content(300, "write_branches.json"))).toEqual({ dropped: [] });
    const two = await store.replace(
      300,
      "selected.json",
      JSON.stringify({
        must_know: [{ cluster_index: 0, article_ids: ["A1"] }],
        should_know: [{ cluster_index: 9, article_ids: ["A99"] }],
      }),
    );
    await acts.planStories(300, two, clustersPtr);
    expect(JSON.parse(await store.content(300, "write_branches.json"))).toEqual({
      dropped: [{ index: 1, tier: "should_know", reason: "no article in this run's CSVs" }],
    });
    expect(lines).toEqual(["write s01 DROPPED (should_know): no article in this run's CSVs"]);
  });
  it("records the issue's budget, each planned story's tier and cluster label, for the writers", async () => {
    const { store, acts } = await setup({ must_know: [story] });
    const two = await store.replace(
      300,
      "selected.json",
      JSON.stringify({
        must_know: [{ cluster_index: 0, article_ids: ["A1"] }],
        should_know: [{ cluster_index: 1, article_ids: ["A3"] }],
      }),
    );
    await acts.planStories(300, two, (await store.find(300, "clusters.json"))!);
    expect(JSON.parse(await store.content(300, "issue_budget.json"))).toEqual([
      { index: 0, tier: "must_know", cluster: 0, story: "a" },
      { index: 1, tier: "should_know", cluster: 1, story: "b" },
    ]);
  });
});
describe("writeStory activity", () => {
  it("gives the branch only its evidence, links scrubbed, and stores {plan, story} under the story's name", async () => {
    const { store, sel, seen, acts } = await setup({ must_know: [story] });
    const p = await acts.writeStory(300, plan, sel);
    expect(p.name).toBe(draftName(0));
    expect(JSON.parse(await store.get(p))).toEqual({ plan, story: { story_id: "S1", ...story } });
    expect(seen.files).toEqual(["article_fulltext.json", "articles_1.csv", "recap.txt", "selected.json"]);
    expect(seen.csv).toContain("A1,hn,T1");
    expect(seen.csv).toContain("A2,bbc,T2");
    expect(seen.csv).not.toContain("A3");
    expect(seen.csv).toContain("[link]");
    expect(JSON.parse(seen.ft ?? "{}")).toEqual({ A1: { text: "full one" } });
    expect(JSON.parse(seen.selected ?? "{}")).toEqual({
      must_know: [{ article_ids: ["A1"], cluster_index: 0 }],
      should_know: [],
      not_covered_blurb: "Held back X.",
    });
    expect(seen.options?.maxBudgetUsd).toBe(1);
    expect(seen.options?.tools).toEqual(["Read", "Grep"]);
    expect(await acts.writeStory(300, plan, sel)).toEqual(p);
    expect(seen.n).toBe(1);
  });
  it("shows the writer the other stories in the issue, never its own (run 301 led two stories with one bill)", async () => {
    const { store, sel, seen, acts } = await setup({ must_know: [story] });
    await store.put(
      300,
      "issue_budget.json",
      JSON.stringify([
        { index: 0, tier: "must_know", cluster: 0, story: "a" },
        { index: 1, tier: "should_know", cluster: 1, story: "Trump signs Russia sanctions bill" },
      ]),
    );
    await acts.writeStory(300, plan, sel);
    expect(seen.budget).toBe("should_know | Trump signs Russia sanctions bill\n");
    expect(seen.files).toContain("issue_budget.txt");
  });
  it("leaves out a story on the writer's own cluster, whose label is the writer's own event, and a label with no event", async () => {
    const { store, sel, seen, acts } = await setup({ must_know: [story] });
    await store.put(
      300,
      "issue_budget.json",
      JSON.stringify([
        { index: 0, tier: "must_know", cluster: 0, story: "a" },
        { index: 1, tier: "should_know", cluster: 0, story: "a" },
        { index: 2, tier: "should_know", cluster: 7, story: "cluster 8" },
        { index: 3, tier: "should_know", cluster: 1, story: "b" },
      ]),
    );
    await acts.writeStory(300, plan, sel);
    expect(seen.budget).toBe("should_know | b\n");
  });
  it("keeps a line from a budget that predates the cluster field, and a real label that starts with 'cluster'", async () => {
    const { store, sel, seen, acts } = await setup({ must_know: [story] });
    await store.put(
      300,
      "issue_budget.json",
      JSON.stringify([
        { index: 0, tier: "must_know", story: "a" },
        { index: 1, tier: "should_know", story: "b" },
        { index: 2, tier: "should_know", cluster: 4, story: "cluster 8 talks collapse" },
      ]),
    );
    await acts.writeStory(300, plan, sel);
    expect(seen.budget).toBe("should_know | b\nshould_know | cluster 8 talks collapse\n");
  });
  it("writes without a budget when the run has none (a run planned before the budget existed)", async () => {
    const { sel, seen, acts } = await setup({ must_know: [story] });
    await acts.writeStory(300, plan, sel);
    expect(seen.budget).toBeUndefined();
  });
  it("a draft written for a different plan is quarantined and rewritten", async () => {
    const { store, sel, seen, acts } = await setup({ must_know: [story] });
    await store.put(300, draftName(0), JSON.stringify({ plan: { ...plan, contextIds: ["A1"] }, story }));
    await acts.writeStory(300, plan, sel);
    expect(seen.n).toBe(1);
    expect(await store.statuses(300, draftName(0))).toEqual(["quarantined", "current"]);
  });
  it("a content problem fails retryably and stores nothing", async () => {
    const { store, sel, acts } = await setup({ must_know: [{ ...story, sources: [{ article_id: "A3" }] }] });
    await expect(acts.writeStory(300, plan, sel)).rejects.toThrow(/outside its evidence: A3/);
    expect(await store.find(300, draftName(0))).toBeUndefined();
  });
});

describe("writeStory reuse", () => {
  it("records the input key, and a changed article in the evidence runs the writer again and quarantines the old draft", async () => {
    const { store, sel, seen, acts } = await setup({ must_know: [story] });
    await acts.writeStory(300, plan, sel);
    expect(await store.inputKeyOf(300, draftName(0))).toMatch(/^[0-9a-f]{64}$/);
    await acts.writeStory(300, plan, sel);
    expect(seen.n).toBe(1);
    const changed =
      'article_id,source_id,title,published,summary\nA1,hn,T1,2026-09-18,"Changed"\nA2,bbc,T2,2026-09-18,S2\nA3,bbc,T3,2026-09-18,S3\n';
    await store.replace(300, "articles_1.csv", changed);
    await store.replace(300, "article_index.json", articleIndexFor(changed));
    await acts.writeStory(300, plan, sel);
    expect(seen.n).toBe(2);
    expect(await store.statuses(300, draftName(0))).toEqual(["quarantined", "current"]);
  });
  it("a different operator note runs the writer again", async () => {
    const { sel, seen, acts } = await setup({ must_know: [story] });
    await acts.writeStory(300, plan, sel);
    await acts.writeStory(300, plan, sel, "lead with the vote");
    expect(seen.n).toBe(2);
  });
  it("a draft stored before input keys existed is reused when it is for the same plan", async () => {
    const { store, sel, seen, acts } = await setup({ must_know: [story] });
    const old = await store.put(300, draftName(0), JSON.stringify({ plan, story }));
    expect(await acts.writeStory(300, plan, sel)).toEqual(old);
    expect(seen.n).toBe(0);
  });
});
