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
    expect(WORKFLOW).toMatch(/verdict\.coherence\(/);
    expect(WORKFLOW).toMatch(/attributing\.attribute\(/);
    expect(WORKFLOW).toMatch(/model\.extractBatch\(/);
    expect([
      PROD_POLICY.select.timeoutMs,
      PROD_POLICY.coherence.timeoutMs,
      PROD_POLICY.cluster.timeoutMs,
      PROD_POLICY.attribute.timeoutMs,
    ]).toEqual([45, 45, 45, 10].map((m) => m * 60_000));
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
});
