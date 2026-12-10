import { createHash } from "node:crypto";
import { initMessage } from "../runner/fake-init.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SdkQuery } from "../runner/run-stage.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { openDb } from "../store/db.ts";
import { articleIndexFor, freshDb } from "../store/test-db.ts";
import { PROD_POLICY, replay } from "./stage-replay.ts";

const AGENTS = new URL("../../agents/", import.meta.url).pathname;
const WORKFLOW = readFileSync(new URL("../workflow/digest.workflow.ts", import.meta.url), "utf8");

async function selectInputs(run: number, withClusters = true): Promise<ArtifactStore> {
  const store = new ArtifactStore(await freshDb([run]));
  const csv = "article_id,source_id,title,published,summary\nA1,bbc,Vote,2026-09-18,Count\n";
  await store.put(run, "articles_1.csv", csv);
  await store.put(run, "article_index.json", articleIndexFor(csv));
  if (withClusters) await store.put(run, "clusters.json", '{"clusters":[{"story":"s","article_ids":["A1"]}]}');
  await store.put(run, "recap.txt", "recap");
  await store.put(run, "sources.csv", "id,name\nbbc,BBC\n");
  return store;
}

async function repairInputs(run: number): Promise<ArtifactStore> {
  const store = new ArtifactStore(await freshDb([run]));
  const csv = "article_id,source_id,title,published,summary\nA5,bbc,Deal,2026-09-18,Deal signed on Friday\n";
  await store.put(run, "articles_1.csv", csv);
  await store.put(run, "article_index.json", articleIndexFor(csv));
  await store.put(run, "article_fulltext.json", JSON.stringify({ A5: "Deal text" }));
  await store.put(
    run,
    "draft_s00.json",
    JSON.stringify({
      plan: { index: 0, tier: "must_know", storyIds: ["A5"], contextIds: ["A5"] },
      story: {
        headline: "Deal signed",
        summary: "Deal signed on Friday",
        why_it_matters: "Why it matters",
        sources: [{ article_id: "A5" }],
      },
    }),
  );
  await store.put(
    run,
    "coherence_report.json",
    JSON.stringify({
      results: [
        {
          headline: "Deal signed",
          article_ids: ["A5"],
          pass: false,
          reason: "summary: Friday is absent",
          failed_fields: ["summary"],
          failure_kinds: { summary: "unsupported" },
          claims: [{ field: "summary", text: "signed on Friday", supported_by: ["A5"] }],
        },
      ],
    }),
  );
  await store.put(
    run,
    "repair_resolution.json",
    JSON.stringify({
      input: "old",
      results: [
        { article_ids: ["A5"], status: "repaired", recheck_pass: true, patched_fields: { summary: "An old fix." } },
      ],
    }),
  );
  return store;
}

const okResult = (structured_output: unknown): SDKMessage =>
  ({
    type: "result",
    subtype: "success",
    result: "",
    structured_output,
    total_cost_usd: 0.1,
    usage: {},
    duration_ms: 5,
    is_error: false,
    num_turns: 1,
    session_id: "s",
  }) as unknown as SDKMessage;

const hangs: SdkQuery = (({ options }: { options?: Options }) =>
  (async function* () {
    yield initMessage(options);
    await new Promise((_, reject) =>
      options?.abortController?.signal.addEventListener("abort", () =>
        reject(new Error("aborted by the replay's timeout")),
      ),
    );
    yield undefined as unknown as SDKMessage;
  })()) as unknown as SdkQuery;

async function putAll(store: ArtifactStore, run: number, files: [string, string][]) {
  for (const [n, c] of files) await store.put(run, n, c);
}

async function writeInputs(run: number): Promise<ArtifactStore> {
  const store = new ArtifactStore(await freshDb([run]));
  const csv =
    [
      "article_id,source_id,title,published,summary",
      ...[1, 2, 3, 4, 5, 6].map((i) => `A${i},bbc,T${i},2026-09-18,S${i}`),
    ].join("\n") + "\n";
  const clusters = [0, 1, 2].map((i) => ({ story: `s${i}`, article_ids: [`A${2 * i + 1}`, `A${2 * i + 2}`] }));
  const drafts = [0, 1, 2].map((i) => {
    const plan = {
      index: i,
      tier: i ? "should_know" : "must_know",
      storyIds: [`A${2 * i + 1}`],
      contextIds: clusters[i]!.article_ids,
      clusterIndex: i,
    };
    const story = {
      story_id: `S${i + 1}`,
      headline: `Old ${i}`,
      summary: "Old S",
      why_it_matters: "Old W",
      sources: [{ article_id: plan.storyIds[0] }],
    };
    return [`draft_s${String(i).padStart(2, "0")}.json`, JSON.stringify({ plan, story })] as [string, string];
  });
  const selected = {
    must_know: [{ cluster_index: 0, article_ids: ["A1"] }],
    should_know: [
      { cluster_index: 1, article_ids: ["A3"] },
      { cluster_index: 2, article_ids: ["A5"] },
    ],
  };
  await putAll(store, run, [
    ["articles_1.csv", csv],
    ["article_index.json", articleIndexFor(csv)],
    ["clusters.json", JSON.stringify({ clusters })],
    ["selected.json", JSON.stringify(selected)],
    ...drafts,
  ]);
  return store;
}

async function threadsInputs(run: number): Promise<{ store: ArtifactStore; dbUrl: string }> {
  const dbUrl = await freshDb([298, 299, run, run + 1]);
  const store = new ArtifactStore(dbUrl);
  const csv =
    [
      "article_id,source_id,title,published,summary",
      ...[1, 2, 3, 4].map((i) => `A${i},bbc,T${i},2026-09-18,S${i}`),
    ].join("\n") + "\n";
  const clusters = [
    { story: "Iran talks in Geneva", article_ids: ["A1", "A2"] },
    { story: "EU AI act", article_ids: ["A3", "A4"] },
  ];
  const selected = {
    must_know: [{ cluster_index: 0, article_ids: ["A1", "A2"] }],
    should_know: [{ cluster_index: 1, article_ids: ["A3", "A4"] }],
  };
  await putAll(store, run, [
    ["articles_1.csv", csv],
    ["article_index.json", articleIndexFor(csv)],
    ["clusters.json", JSON.stringify({ clusters })],
    ["selected.json", JSON.stringify(selected)],
    ["thread_assignments.json", "[]"],
    ["thread_links.json", "{}"],
    ["thread_installments.json", "[]"],
  ]);
  const db = openDb(dbUrl);
  const tid = (await db.one<{ id: number }>("INSERT INTO threads (created_run_id) VALUES (298) RETURNING id"))!.id;
  const content = JSON.stringify({ whats_new: [{ fact: "Talks opened.", sources: ["A9"] }] });
  await db.run(
    "INSERT INTO thread_updates (thread_id, run_id, label, is_continuation, content) VALUES ($1,298,'Iran nuclear talks open',false,NULL),($1,299,'Iran nuclear talks',true,$2),($1,$3,'Iran talks in Geneva',true,$2),($1,$4,'Later label',true,$2)",
    [tid, content, run, run + 1],
  );
  return { store, dbUrl };
}

function fakeStage(calls: { n: number }, seen: { stage: string; prompt: string }[]): SdkQuery {
  return (({ prompt, options }: { prompt: string; options?: Options }) =>
    (async function* () {
      yield initMessage(options);
      const system = typeof options?.systemPrompt === "string" ? options.systemPrompt : "";
      if (system.includes("news writer")) {
        calls.n++;
        const sel = JSON.parse(readFileSync(join(options?.cwd ?? "", "selected.json"), "utf8")) as {
          must_know: { article_ids: string[] }[];
          should_know: { article_ids: string[] }[];
        };
        const article_id = sel.must_know[0]?.article_ids[0] ?? sel.should_know[0]!.article_ids[0]!;
        const story = { headline: "New H", summary: "New S", why_it_matters: "New W", sources: [{ article_id }] };
        yield okResult({ must_know: [story], should_know: [story] });
        return;
      }
      const stage = system.includes("track ongoing") ? "link" : system.includes("EVOLVING") ? "synthesis" : "audit";
      seen.push({ stage, prompt });
      const installment = {
        whats_new: [{ fact: "Talks resumed.", sources: ["A1"] }],
        resolved: [{ question: "Will talks move?", how: "They did." }],
        new_questions: [],
        still_open: [],
      };
      yield okResult(
        stage === "link"
          ? {
              links: [
                { story: 0, thread: 1 },
                { story: 1, thread: null },
              ],
            }
          : stage === "synthesis"
            ? installment
            : { verdicts: [{ id: 1, supported: true }] },
      );
    })()) as unknown as SdkQuery;
}

describe("stage replay", () => {
  it("holds each mode to the workflow's proxy for that stage", () => {
    const proxy = (name: string) =>
      WORKFLOW.match(new RegExp(`const ${name} = proxyActivities<Activities>\\(\\{([\\s\\S]*?)\\}\\);`))?.[1] ?? "";
    expect(proxy("model")).toMatch(
      /startToCloseTimeout: "45 minutes"[\s\S]*maximumAttempts: MODEL_MAX_ATTEMPTS, initialInterval: "5 minutes", backoffCoefficient: 2/,
    );
    expect(proxy("verdict")).toMatch(/startToCloseTimeout: "45 minutes"[\s\S]*maximumAttempts: 1 /);
    expect(proxy("attributing")).toMatch(/startToCloseTimeout: "10 minutes"[\s\S]*maximumAttempts: 1 /);
    expect(WORKFLOW).toMatch(/model\.select\(/);
    expect(WORKFLOW).toMatch(/model\.repair\(/);
    expect(WORKFLOW).toMatch(/verdict\.coherence\(/);
    expect(WORKFLOW).toMatch(/attributing\.attribute\(/);
    expect(WORKFLOW).toMatch(/model\.extractBatch\(/);
    expect(WORKFLOW).toMatch(/model\.writeStory\(/);
    expect([PROD_POLICY.write.timeoutMs, PROD_POLICY.threads.timeoutMs]).toEqual([45, 15].map((m) => m * 60_000));
  });

  it("a missing input is the harness's failure: it throws instead of counting against the variant", async () => {
    await expect(replay("select", await selectInputs(500, false), 500, AGENTS)).rejects.toThrow(/clusters\.json/);
    await expect(replay("coherence", await selectInputs(502), 502, AGENTS)).rejects.toThrow(/draft_sNN/);
    const withDraft = await selectInputs(504);
    await withDraft.put(504, "draft_s00.json", "{}");
    await expect(replay("coherence", withDraft, 504, AGENTS)).rejects.toThrow(/article_fulltext\.json/);
  });

  it("an override typo or a malformed stored input is the harness's failure too", async () => {
    const typo = mkdtempSync(join(tmpdir(), "agents-"));
    cpSync(AGENTS, typo, { recursive: true });
    writeFileSync(
      join(typo, "select.md"),
      readFileSync(join(AGENTS, "select.md"), "utf8").replace("effort: high", "effort: hihg"),
    );
    await expect(replay("select", await selectInputs(505), 505, typo)).rejects.toThrow(/effort/);
    const bad = await selectInputs(506);
    await bad.put(506, "draft_s00.json", "{}");
    await bad.put(506, "coherence_report.json", "not json");
    await bad.put(506, "repair_resolution.json", '{"results":[]}');
    await expect(replay("attribute", bad, 506, AGENTS)).rejects.toThrow();
  });

  it("a model call that fails is a result, with what a run would have done", async () => {
    const fails: SdkQuery = (({ options }: { options?: Options }) =>
      (async function* () {
        yield initMessage(options);
        yield {
          type: "result",
          subtype: "error_max_structured_output_retries",
          is_error: true,
          result: "",
          usage: {},
          total_cost_usd: 0,
          duration_ms: 1,
          num_turns: 1,
          session_id: "s",
        } as unknown as SDKMessage;
      })()) as unknown as SdkQuery;
    const r = await replay("select", await selectInputs(503), 503, AGENTS, { query: fails });
    expect(r.artifact).toBeNull();
    expect(r.failure?.error).toMatch(/error_max_structured_output_retries/);
    expect(r.failure?.prodOnFailure).toMatch(/parks for an operator/);
  });

  it("a SELECT replay from prepare rebuilds the articles from the run's table and reclusters before SELECT reads them", async () => {
    const dbUrl = await freshDb([507]);
    const store = new ArtifactStore(dbUrl);
    await store.put(507, "sources.csv", "id,name,bias,factuality,perspective\nbbc,BBC,center,high,national\n");
    await store.put(507, "recap.txt", "recap");
    const csv1 = "article_id,source_id,title,published,summary\nA1,bbc,Vote,2026-09-18,Cou\n";
    const csv2 = "article_id,source_id,title,published,summary\nA9,bbc,Stale,2026-09-18,s\n";
    await store.put(507, "articles_1.csv", csv1);
    await store.put(507, "articles_2.csv", csv2);
    await store.put(507, "article_index.json", articleIndexFor(csv1 + csv2));
    await store.put(507, "clusters.json", '{"clusters":[{"story":"old","article_ids":["A9"]}]}');
    const full = "The count ends tonight and the opposition leads in every district reported so far.";
    await openDb(dbUrl).run(
      "INSERT INTO articles (run_id, source_id, title, url, published_raw, summary) VALUES (507, 'bbc', 'Vote', 'https://bbc.co.uk/a', '2026-09-18', $1)",
      [full],
    );
    const selectSaw: Record<string, string> = {};
    const q: SdkQuery = (({ options }: { options?: Options }) =>
      (async function* () {
        yield initMessage(options);
        const extract = JSON.stringify(options?.outputFormat ?? {}).includes("primary_event");
        if (!extract && options?.cwd)
          for (const f of readdirSync(options.cwd)) selectSaw[f] = readFileSync(join(options.cwd, f), "utf8");
        yield {
          type: "result",
          subtype: "success",
          result: "",
          structured_output: extract
            ? { items: [{ article_id: "A1", entities: ["Sweden"], keywords: ["vote"], primary_event: "Swedish vote" }] }
            : { must_know: [{ cluster_id: "C1", article_ids: ["A1"] }], should_know: [] },
          total_cost_usd: 0.01,
          usage: {},
          duration_ms: 1,
          is_error: false,
          num_turns: 1,
          session_id: "s",
        } as unknown as SDKMessage;
      })()) as unknown as SdkQuery;
    const r = await replay("select", store, 507, AGENTS, { query: q, from: { stage: "prepare", dbUrl } });
    expect(r.failure).toBeUndefined();
    expect(r.usage.calls).toBe(2);
    expect(Object.keys(selectSaw).filter((f) => f.startsWith("articles_"))).toEqual(["articles_1.csv"]);
    expect(selectSaw["articles_1.csv"]).toContain(full);
    const names = await store.names(507);
    expect(names.filter((n) => /^articles_|^article_index/.test(n))).toEqual([]);
    expect(names).toContain("corpus.json");
    expect(selectSaw["clusters.json"]).toContain("Swedish vote");
    expect(selectSaw["clusters.json"]).not.toContain("A9");
  });

  it("a hung model call ends at the timeout instead of hanging the replay", async () => {
    const t0 = Date.now();
    const r = await replay("select", await selectInputs(501), 501, AGENTS, { query: hangs, timeoutMs: 200 });
    expect(r.failure?.error).toMatch(/abort/i);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it("a REPAIR replay tags an old coherence report, forces a rerun, and carries the request with each story before and after", async () => {
    const calls: string[] = [];
    const q: SdkQuery = (({ options }: { options?: Options }) =>
      (async function* () {
        yield initMessage(options);
        const isRepair = JSON.stringify(options?.systemPrompt ?? "").includes("correction editor");
        calls.push(isRepair ? "repair" : "recheck");
        yield isRepair
          ? okResult({ results: [{ story_id: "S1", summary: "Deal signed.", action: "deleted_unsupported" }] })
          : okResult({
              results: [{ story_id: "S1", headline: "Deal signed", article_ids: ["A5"], pass: true, reason: "ok" }],
            });
      })()) as unknown as SdkQuery;
    const store = await repairInputs(508);
    const r = await replay("repair", store, 508, AGENTS, { query: q });
    expect(r.failure).toBeUndefined();
    expect(calls).toEqual(["repair", "recheck"]);
    expect(r.artifact).toMatchObject({
      results: [{ story_id: "S1", status: "repaired", patched_fields: { summary: "Deal signed." } }],
    });
    expect(r.request).toEqual([
      {
        story_id: "S1",
        article_ids: ["A5"],
        failed_fields: ["summary"],
        reason: "summary: Friday is absent",
        failure_kinds: { summary: "unsupported" },
        fields: { headline: "Deal signed", summary: "Deal signed on Friday", why_it_matters: "Why it matters" },
      },
    ]);
    expect(r.stories).toEqual([
      {
        story_id: "S1",
        article_ids: ["A5"],
        request: {
          story_id: "S1",
          article_ids: ["A5"],
          failed_fields: ["summary"],
          reason: "summary: Friday is absent",
          failure_kinds: { summary: "unsupported" },
          fields: { headline: "Deal signed", summary: "Deal signed on Friday", why_it_matters: "Why it matters" },
          claims: [{ field: "summary", text: "signed on Friday", supported_by: ["A5"] }],
        },
        before: { headline: "Deal signed", summary: "Deal signed on Friday", why_it_matters: "Why it matters" },
        after: { headline: "Deal signed", summary: "Deal signed.", why_it_matters: "Why it matters" },
      },
    ]);
    const tagged = JSON.parse(await store.content(508, "coherence_report.json")) as {
      results: { story_id?: string }[];
    };
    expect(tagged.results[0]?.story_id).toBe("S1");
    const again = await replay("repair", store, 508, AGENTS, { query: q });
    expect(again.failure).toBeUndefined();
    expect(calls).toEqual(["repair", "recheck", "repair", "recheck"]);
  });

  it("a REPAIR replay with no drafts is the harness's failure", async () => {
    await expect(replay("repair", await selectInputs(509), 509, AGENTS)).rejects.toThrow(/draft_sNN/);
  });

  it("a WRITE replay rewrites a seeded sample of two stories with force and keeps the stored drafts as reference", async () => {
    const store = await writeInputs(510);
    const calls = { n: 0 };
    const r = await replay("write", store, 510, AGENTS, { query: fakeStage(calls, []), stories: 2 });
    expect(calls.n).toBe(2);
    const expected = [0, 1, 2]
      .map((i) => ({ i, rank: createHash("sha256").update(`510:${i}`).digest("hex") }))
      .toSorted((a, b) => (a.rank < b.rank ? -1 : 1))
      .slice(0, 2)
      .map((x) => `S${x.i + 1}`);
    expect(r.artifact).toMatchObject({
      stories: expected.map((id) => ({ story_id: id, draft: { story: { headline: "New H" } } })),
    });
    const ref = r.reference as {
      stories: { story_id: string; draft: { story: { headline: string }; plan: { storyIds: string[] } } }[];
    };
    expect(ref.stories.map((s) => s.story_id)).toEqual(expected);
    expect(ref.stories.map((s) => s.draft.story.headline)).toEqual(
      expected.map((id) => `Old ${Number(id.slice(1)) - 1}`),
    );
    expect(expected.map((id) => r.context?.[id])).toEqual(
      ref.stories.map((s) => ({ article_ids: s.draft.plan.storyIds })),
    );
  });

  it("a WRITE replay with no stored draft for a picked story is the harness's failure", async () => {
    const store = await writeInputs(511);
    for (const n of ["draft_s00.json", "draft_s01.json", "draft_s02.json"]) await store.quarantine(511, n);
    await expect(replay("write", store, 511, AGENTS)).rejects.toThrow(/draft_s\d+\.json/);
  });

  it("a THREADS replay clears the run's and later thread rows, forces link synthesis and audit, and returns the new installments", async () => {
    const { store, dbUrl } = await threadsInputs(512);
    const seen: { stage: string; prompt: string }[] = [];
    const r = await replay("threads", store, 512, AGENTS, { query: fakeStage({ n: 0 }, seen), dbUrl });
    expect(seen.map((s) => s.stage)).toEqual(["link", "synthesis", "audit"]);
    expect(seen[0]!.prompt).toContain("[1] Iran nuclear talks open -> Iran nuclear talks");
    expect(r.artifact).toMatchObject([
      { thread_id: 1, whats_new: [{ fact: "Talks resumed.", sources: ["A1"] }], cited_ids: ["A1"] },
    ]);
  });
});
