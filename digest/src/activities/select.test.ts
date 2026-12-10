import { initMessage } from "../runner/fake-init.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SdkQuery } from "../runner/run-stage.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { articleIndexFor, freshDb } from "../store/test-db.ts";
import { checkSelected, SELECT_CAPS, SelectedSchema } from "../contracts/selected.ts";
import { selectActivity, SELECT_OUTPUT } from "./select.ts";

const AGENTS = new URL("../../agents/", import.meta.url).pathname;
const p0 = { runId: 300, name: "x", sha256: "0".repeat(64) };

function fakeQuery(
  structured: unknown,
  seen: { n: number; options?: Options; files?: string[]; articles?: string },
): SdkQuery {
  return (({ options }: { prompt: string; options?: Options }) => {
    seen.n++;
    if (options) seen.options = options;
    const cwd = options?.cwd ?? "";
    seen.files = readdirSync(cwd).toSorted();
    seen.articles = readFileSync(join(cwd, "articles_1.csv"), "utf8");
    return (function* () {
      yield initMessage(options);
      yield {
        type: "result",
        subtype: "success",
        result: "",
        structured_output: structured,
        total_cost_usd: 0.7,
        usage: {},
        duration_ms: 5,
        is_error: false,
        num_turns: 9,
        session_id: "s",
      } as unknown as SDKMessage;
    })();
  }) as unknown as SdkQuery;
}

async function setup(structured: unknown, clusters = '{"clusters":[{"story":"s","article_ids":["A1","A2"]}]}') {
  const store = new ArtifactStore(await freshDb([300]));
  const csv =
    'article_id,source_id,title,published,summary\nA1,hn,Jemalloc,2026-09-18,Article URL: https://github.com/x\n"A2",bbc,Vote,2026-09-18,"Count, early"\n';
  await store.put(300, "articles_1.csv", csv);
  await store.put(300, "article_index.json", articleIndexFor(csv));
  await store.put(300, "clusters.json", clusters);
  await store.put(300, "recap.txt", "recap");
  await store.put(300, "sources.csv", "id,name\nhn,HN\n");
  await store.put(300, "weekly_recap.txt", "weekly");
  const seen: { n: number; options?: Options; files?: string[]; articles?: string } = { n: 0 };
  return { store, seen, select: selectActivity({ store, agentsDir: AGENTS, query: fakeQuery(structured, seen) }) };
}
const good = {
  must_know: [{ cluster_index: 0, article_ids: ["A1", "A2"] }],
  should_know: [],
  not_covered_blurb: "Nothing held back.",
};
const goodModel = { ...good, must_know: [{ cluster_id: "C1", article_ids: ["A1", "A2"] }] };

describe("select activity", () => {
  it("materialises the inputs with links scrubbed, runs with Read and Grep only, and stores the checked selection", async () => {
    const { store, seen, select } = await setup(goodModel);
    const p = await select(300, p0, p0);
    expect(JSON.parse(await store.get(p))).toEqual(good);
    expect(seen.files).toEqual(["articles_1.csv", "clusters.json", "recap.txt", "sources.csv", "weekly_recap.txt"]);
    expect(seen.articles).toContain("Article URL: [link]");
    expect(seen.articles!.split("\n")[0]).toBe("article_id,source_id,title,summary");
    expect(seen.options?.tools).toEqual(["Read", "Grep"]);
    expect(seen.options?.effort).toBe("high");
    expect(seen.options?.outputFormat).toMatchObject({ type: "json_schema" });
    expect(JSON.stringify(seen.options?.outputFormat)).toContain("cluster_id");
    expect(JSON.stringify(seen.options?.outputFormat)).not.toContain("cluster_index");
    expect(existsSync(seen.options?.cwd ?? "")).toBe(false);
    expect(await select(300, p0, p0)).toEqual(p);
    expect(seen.n).toBe(1);
  });
  it("persists an operator note as an input artifact of the run", async () => {
    const { store, select } = await setup(goodModel);
    await select(300, p0, p0, "prefer the Sudan story");
    const name = (await store.names(300)).find((n) => n.startsWith("operator_note.select."));
    expect(name && (await store.content(300, name))).toBe("prefer the Sudan story");
  });
  it("a citation to an id the run does not have is a retryable failure that stores nothing", async () => {
    const { store, select } = await setup({
      must_know: [{ cluster_id: "C1", article_ids: ["A1", "A77"] }],
      should_know: [],
    });
    await expect(select(300, p0, p0)).rejects.toThrow(/unknown ids A77/);
    expect(await store.find(300, SELECT_OUTPUT)).toBeUndefined();
  });
  it("a pick naming cluster_id C3 is stored with cluster_index 2", async () => {
    const clusters = JSON.stringify({
      clusters: [
        { story: "one", article_ids: ["A1"] },
        { story: "two", article_ids: ["A2"] },
        { story: "three", article_ids: ["A2"] },
      ],
    });
    const { store, select } = await setup(
      { must_know: [{ cluster_id: "C3", article_ids: ["A2"] }], should_know: [] },
      clusters,
    );
    const p = await select(300, p0, p0);
    expect(JSON.parse(await store.get(p))).toEqual({
      must_know: [{ cluster_index: 2, article_ids: ["A2"] }],
      should_know: [],
    });
  });
  it("an unknown cluster_id is a retryable failure that stores nothing", async () => {
    const { store, select } = await setup({
      must_know: [{ cluster_id: "C9", article_ids: ["A1"] }],
      should_know: [],
    });
    await expect(select(300, p0, p0)).rejects.toThrow(/unknown cluster_id C9/);
    expect(await store.find(300, SELECT_OUTPUT)).toBeUndefined();
  });
  it("a pick may cite articles from other clusters, as a merge of two stories does", async () => {
    const clusters = JSON.stringify({
      clusters: [
        { story: "one", article_ids: ["A1"] },
        { story: "two", article_ids: ["A2"] },
      ],
    });
    const { store, select } = await setup(
      { must_know: [{ cluster_id: "C1", article_ids: ["A2"] }], should_know: [] },
      clusters,
    );
    await select(300, p0, p0);
    expect(SelectedSchema.parse(JSON.parse((await store.content(300, SELECT_OUTPUT)) ?? "{}")).must_know).toEqual([
      { cluster_index: 0, article_ids: ["A2"] },
    ]);
  });
  it("checkSelected flags empty picks and an empty selection", async () => {
    expect(checkSelected({ must_know: [], should_know: [] }, new Set())).toEqual(["selected nothing"]);
    expect(checkSelected({ must_know: [{ cluster_index: 0, article_ids: [] }], should_know: [] }, new Set())).toEqual([
      "must_know[0] cites no articles",
    ]);
  });
  it("checkSelected flags a tier over its cap", () => {
    const known = new Set(["A1"]);
    const picks = Array.from({ length: 7 }, (_, i) => ({ cluster_index: i, article_ids: ["A1"] }));
    expect(checkSelected({ must_know: picks, should_know: [] }, known)).toEqual([
      "must_know has 7 picks; the cap is 6",
    ]);
    expect(checkSelected({ must_know: picks.slice(0, 6), should_know: [] }, known)).toEqual([]);
  });
  it("select.md states the same hard caps as SELECT_CAPS", () => {
    const md = readFileSync(join(AGENTS, "select.md"), "utf8");
    const mustMax = md.match(/`must_know` \(target [^)]*hard max (\d+)\)/)?.[1];
    const shouldMax = md.match(/`should_know` \(target [^)]*hard max (\d+)\)/)?.[1];
    expect({ must_know: Number(mustMax), should_know: Number(shouldMax) }).toEqual(SELECT_CAPS);
  });
  it("a second call with the same inputs reuses the stored selection without calling the model", async () => {
    const { store, seen, select } = await setup(goodModel);
    const p = await select(300, p0, p0);
    expect(await store.inputKeyOf(300, SELECT_OUTPUT)).toMatch(/^[0-9a-f]{64}$/);
    expect(await select(300, p0, p0)).toEqual(p);
    expect(seen.n).toBe(1);
  });
  it("an article file that changed since the stored selection runs the model again and quarantines the old output", async () => {
    const { store, seen, select } = await setup(goodModel);
    await select(300, p0, p0);
    await store.replace(
      300,
      "articles_1.csv",
      'article_id,source_id,title,published,summary\nA1,hn,Jemalloc,2026-09-18,Changed\n"A2",bbc,Vote,2026-09-18,"Count, early"\n',
    );
    await select(300, p0, p0);
    expect(seen.n).toBe(2);
    expect(await store.statuses(300, SELECT_OUTPUT)).toEqual(["quarantined", "current"]);
  });
  it("a selection stored before input keys existed is reused when it parses", async () => {
    const { store, seen, select } = await setup(goodModel);
    const old = await store.put(300, SELECT_OUTPUT, JSON.stringify(good));
    expect(await select(300, p0, p0)).toEqual(old);
    expect(seen.n).toBe(0);
  });
  it("force replaces; a missing required input is non-retryable", async () => {
    const { store, seen, select } = await setup(goodModel);
    await store.put(300, SELECT_OUTPUT, '{"must_know":[],"should_know":[]}');
    await select(300, p0, p0, undefined, { force: true });
    expect(seen.n).toBe(1);
    const bare = new ArtifactStore(await freshDb([301]));
    await expect(selectActivity({ store: bare, agentsDir: AGENTS })(301, p0, p0)).rejects.toMatchObject({
      nonRetryable: true,
      type: "MissingInput",
    });
  });
});
