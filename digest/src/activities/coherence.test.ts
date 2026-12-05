import { initMessage } from "../runner/fake-init.ts";
import type { UsageRow } from "../store/usage.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SdkQuery } from "../runner/run-stage.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { articleIndexFor, freshDb } from "../store/test-db.ts";
import { coherenceActivity, COHERENCE_OUTPUT, DRAFT_OUTPUT } from "./coherence.ts";
import { unbackedFails } from "../contracts/coherence.ts";
import { buildInlineGrepBody, buildReadLoopBody } from "../render/model/coherence.ts";

const AGENTS = new URL("../../agents/", import.meta.url).pathname;
const PROD = new URL("../../agents/coherence.md", import.meta.url).pathname;

describe("buildInlineGrepBody", () => {
  const body = readFileSync(PROD, "utf8").split("---").slice(2).join("---").trim();
  it("changes only steps 1 and 3 and the tools rule; step 2 and the probes survive byte for byte", async () => {
    const out = buildInlineGrepBody(body, "/in");
    expect(out).toContain("Your input arrives in the next message, inline");
    expect(out).toContain("under `/in/`");
    expect(out).toContain("2. For each story in draft_selections.json");
    expect(out).toContain("before you FAIL a field, use the Grep tool");
    expect(out).not.toContain("Use the Write tool");
    const probes = body.slice(body.indexOf("**For each field, run all three probes"), body.indexOf("**Rules:**"));
    expect(out).toContain(probes);
  });
  it("the read-loop body keeps the probes, drops Write, and reads from the working directory", async () => {
    const out = buildReadLoopBody(body);
    expect(out).toContain("Reply with the JSON object and nothing else");
    expect(out).not.toContain("Use the Write tool");
    expect(out).not.toContain("/app/data/claude_input/");
    const probes = body.slice(body.indexOf("**For each field, run all three probes"), body.indexOf("**Rules:**"));
    expect(out).toContain(probes);
  });
  it("refuses a drifted prompt", async () => {
    expect(() =>
      buildInlineGrepBody(body.replace("2. For each story in draft_selections.json", "2. For every story"), "/in"),
    ).toThrow(/drifted/);
  });
});

const story = (h: string, ids: string[]) => ({
  headline: h,
  summary: "S",
  why_it_matters: "W",
  sources: ids.map((article_id) => ({ article_id })),
});

async function setup(report: unknown, toolCalls: { name: string; target: string }[] = []) {
  const store = new ArtifactStore(await freshDb([300]));
  const csv =
    "article_id,source_id,title,published,summary\nA1,hn,T,2026-09-18,https://x.com/y\nA2,bbc,T2,2026-09-18,s\n";
  await store.put(300, "articles_1.csv", csv);
  await store.put(300, "article_index.json", articleIndexFor(csv));
  const d0 = await store.put(
    300,
    "draft_s00.json",
    JSON.stringify({
      plan: { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1"] },
      story: story("Talks resume", ["A1"]),
    }),
  );
  const d1 = await store.put(
    300,
    "draft_s01.json",
    JSON.stringify({
      plan: { index: 1, tier: "should_know", storyIds: ["A2"], contextIds: ["A2"] },
      story: story("Yen jumps", ["A2"]),
    }),
  );
  const seen: { n: number; prompt?: string; options?: Options; files?: Record<string, string> } = { n: 0 };
  const q = (({ prompt, options }: { prompt: string; options?: Options }) => {
    seen.n++;
    seen.prompt = prompt;
    if (options) seen.options = options;
    if (options?.cwd)
      seen.files = Object.fromEntries(
        readdirSync(options.cwd).map((f) => [f, readFileSync(join(options.cwd!, f), "utf8")]),
      );
    return (function* () {
      yield initMessage(options);
      yield {
        type: "assistant",
        message: {
          content: toolCalls.map((t, i) => ({
            type: "tool_use",
            id: String(i),
            name: t.name,
            input: { pattern: t.target },
          })),
        },
        session_id: "s",
      } as unknown as SDKMessage;
      yield {
        type: "result",
        subtype: "success",
        result: "",
        structured_output: report,
        total_cost_usd: 0.9,
        usage: {},
        duration_ms: 5,
        is_error: false,
        num_turns: 4,
        session_id: "s",
      } as unknown as SDKMessage;
    })();
  }) as unknown as SdkQuery;
  const rows: UsageRow[] = [];
  const act = coherenceActivity({ store, agentsDir: AGENTS, query: q, onUsage: (r) => void rows.push(r) });
  return { store, seen, act, drafts: [d0, d1], rows };
}
const ft = { runId: 300, name: "article_fulltext.json", sha256: "0".repeat(64) };

describe("coherence activity", () => {
  it("hands the Read loop the draft and corpus with links scrubbed, stores the assembled draft and the covered report", async () => {
    const report = {
      results: [
        { story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" },
        {
          story_id: "S2",
          headline: "x",
          article_ids: ["A2"],
          pass: false,
          reason: "summary: 58% absent",
          failed_fields: ["summary"],
          failure_kinds: { summary: "unsupported" },
        },
      ],
    };
    const { store, seen, act, drafts, rows } = await setup(report, [{ name: "Read", target: "articles_1.csv" }]);
    const p = await act(300, drafts, ft);
    expect(JSON.parse(await store.get(p))).toEqual(report);
    const draft = JSON.parse(await store.content(300, DRAFT_OUTPUT)) as {
      must_know: { headline: string }[];
      should_know: { headline: string; why_it_matters?: string }[];
    };
    expect(draft.must_know.map((s) => s.headline)).toEqual(["Talks resume"]);
    expect(Object.keys(draft.must_know[0] ?? {})[0]).toBe("story_id");
    expect([...draft.must_know, ...draft.should_know].map((s) => (s as { story_id?: string }).story_id)).toEqual([
      "S1",
      "S2",
    ]);
    expect(draft.should_know.map((s) => s.headline)).toEqual(["Yen jumps"]);
    expect(Object.keys(seen.files ?? {}).toSorted()).toEqual(["articles_1.csv", "draft_selections.json"]);
    expect(seen.files?.["articles_1.csv"]).toContain("[link]");
    expect(JSON.stringify(seen.files)).not.toContain("https://");
    expect(seen.options?.tools).toEqual(["Read"]);
    expect(rows).toMatchObject([{ stage: "coherence", runId: 300, outcome: "ok", toolCalls: 1 }]);
    expect(await act(300, drafts, ft)).toEqual(p);
    expect(seen.n).toBe(1);
  });
  it("hands the checker only the articles the draft cites, across every articles file and the full text", async () => {
    const report = {
      results: [
        { story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" },
        { story_id: "S2", headline: "Yen jumps", article_ids: ["A2"], pass: true, reason: "ok" },
      ],
    };
    const { store, seen, act, drafts } = await setup(report);
    const csv2 = "article_id,source_id,title,published,summary\nA3,bbc,Uncited,2026-09-18,u\n";
    await store.put(300, "articles_2.csv", csv2);
    await store.replace(
      300,
      "article_index.json",
      JSON.stringify({
        ...JSON.parse(articleIndexFor("article_id,source_id,title,published,summary\nA1,hn,T,x,s\nA2,bbc,T2,x,s\n")),
        ...JSON.parse(articleIndexFor(csv2)),
      }),
    );
    await store.put(300, "article_fulltext.json", JSON.stringify({ A2: "Yen text", A3: "Uncited text" }));
    await act(300, drafts, ft);
    expect(Object.keys(seen.files ?? {}).toSorted()).toEqual([
      "article_fulltext.json",
      "articles_1.csv",
      "draft_selections.json",
    ]);
    expect(seen.files?.["articles_1.csv"]).toMatch(/^article_id,source_id,title,published,summary\nA1,.*\nA2,/);
    expect(seen.files?.["articles_1.csv"]).not.toContain("A3");
    expect(JSON.parse(seen.files?.["article_fulltext.json"] ?? "{}")).toEqual({ A2: "Yen text" });
  });
  it("a matching stored draft survives a missing report and is not quarantined", async () => {
    const report = {
      results: [
        { story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" },
        { story_id: "S2", headline: "Yen jumps", article_ids: ["A2"], pass: true, reason: "ok" },
      ],
    };
    const { store, act, drafts } = await setup(report);
    await act(300, drafts, ft);
    await store.quarantine(300, COHERENCE_OUTPUT);
    await act(300, drafts, ft);
    expect(await store.statuses(300, DRAFT_OUTPUT)).not.toContain("quarantined");
    expect(await store.find(300, COHERENCE_OUTPUT)).toBeDefined();
  });
  it("the same draft reuses the stored report without calling the model", async () => {
    const report = {
      results: [
        { story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" },
        { story_id: "S2", headline: "Yen jumps", article_ids: ["A2"], pass: true, reason: "ok" },
      ],
    };
    const { seen, act, drafts } = await setup(report);
    const p = await act(300, drafts, ft);
    expect(await act(300, drafts, ft)).toEqual(p);
    expect(seen.n).toBe(1);
  });
  it("a changed draft runs the checker again and quarantines the old report and draft", async () => {
    const report = {
      results: [
        { story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" },
        { story_id: "S2", headline: "Yen jumps", article_ids: ["A2"], pass: true, reason: "ok" },
      ],
    };
    const { store, seen, act, drafts } = await setup(report);
    await act(300, drafts, ft);
    const changed = await store.replace(
      300,
      "draft_s01.json",
      JSON.stringify({
        plan: { index: 1, tier: "should_know", storyIds: ["A2"], contextIds: ["A2"] },
        story: story("Yen jumps", ["A2"]),
      }).replace("Yen jumps", "Yen slides"),
    );
    await act(300, [drafts[0]!, changed], ft);
    expect(seen.n).toBe(2);
    expect(await store.statuses(300, COHERENCE_OUTPUT)).toEqual(["quarantined", "current"]);
    expect(await store.statuses(300, DRAFT_OUTPUT)).toEqual(["quarantined", "current"]);
  });
  it("a report stored before input keys existed is reused when it covers the draft", async () => {
    const report = {
      results: [
        { story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" },
        { story_id: "S2", headline: "Yen jumps", article_ids: ["A2"], pass: true, reason: "ok" },
      ],
    };
    const { store, seen, act, drafts } = await setup(report);
    const old = await store.put(300, COHERENCE_OUTPUT, JSON.stringify(report, null, 2));
    expect(await act(300, drafts, ft)).toEqual(old);
    expect(seen.n).toBe(0);
  });
  it("a report that leaves a story unchecked is a failure and stores nothing", async () => {
    const { store, act, drafts } = await setup({
      results: [{ story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" }],
    });
    await expect(act(300, drafts, ft)).rejects.toThrow(/1 unmatched by story id: S2 has no result: Yen jumps/);
    expect(await store.find(300, COHERENCE_OUTPUT)).toBeUndefined();
  });
  it("a result naming a story id the draft does not hold is a failure, even when its articles and headline match", async () => {
    const { store, act, drafts } = await setup({
      results: [
        { story_id: "S1", headline: "Talks resume", article_ids: ["A1"], pass: true, reason: "ok" },
        { story_id: "S7", headline: "Yen jumps", article_ids: ["A2"], pass: true, reason: "ok" },
      ],
    });
    await expect(act(300, drafts, ft)).rejects.toThrow(/2 unmatched by story id: S2 has no result.*unknown S7/);
    expect(await store.find(300, COHERENCE_OUTPUT)).toBeUndefined();
  });
  it("unbackedFails counts fails whose reason quotes no Grep pattern of four or more characters", async () => {
    const r = {
      results: [
        { story_id: "S1", headline: "a", article_ids: [], pass: false, reason: "tenure absent" },
        { story_id: "S2", headline: "b", article_ids: [], pass: false, reason: "58% absent" },
      ],
    };
    expect(
      unbackedFails(r, [
        { name: "Grep", target: "tenure" },
        { name: "Grep", target: "58%" },
      ]),
    ).toBe(1);
  });
});
