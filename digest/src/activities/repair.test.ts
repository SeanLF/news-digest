import { initMessage } from "../runner/fake-init.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SdkQuery } from "../runner/run-stage.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { articleIndexFor, freshDb } from "../store/test-db.ts";
import type { Draft } from "../contracts/draft.ts";
import type { ResolutionDoc } from "../contracts/repair.ts";
import { repairActivity, REPAIR_OUTPUT } from "./repair.ts";
import { describe, expect, it } from "vitest";
import type { StoryId } from "../contracts/plan.ts";
import type { RepairRequest } from "../contracts/repair.ts";
import { applyRepairs, buildRepairRequests, resolveRepairs } from "../contracts/repair.ts";
import { repairFiles } from "../render/model/repair.ts";

const s = (h: string, ids: string[], story_id: StoryId = "S1") => ({
  story_id,
  headline: h,
  summary: "S",
  why_it_matters: "W",
  sources: ids.map((article_id) => ({ article_id })),
});
const draft = {
  must_know: [s("Talks resume", ["A1"], "S1"), s("Vote passes", ["A2", "A3"], "S2")],
  should_know: [s("Yen jumps", ["A4"], "S3")],
  preheader: "",
};

const kindsMatch = (failure_kinds: Record<string, "contradicted" | "unsupported">) => ({
  story_id: "S1",
  headline: "Talks resume",
  article_ids: ["A1"],
  pass: false,
  reason: "summary: absent",
  failed_fields: ["summary" as const],
  failure_kinds,
});

describe("repair", () => {
  it("requests only stories whose every matching failure names repairable fields", async () => {
    const report = {
      results: [
        {
          story_id: "S1",
          headline: "Talks resume",
          article_ids: ["A1"],
          pass: false,
          reason: "summary: 58% absent",
          failed_fields: ["summary" as const],
        },
        { story_id: "S2", headline: "Vote passes", article_ids: ["A3", "A2"], pass: false, reason: "no fields named" },
        { story_id: "S3", headline: "Yen jumps", article_ids: ["A4"], pass: true, reason: "ok" },
      ],
    };
    const reqs = buildRepairRequests(draft, report);
    expect(reqs).toEqual([
      {
        story_id: "S1",
        article_ids: ["A1"],
        failed_fields: ["summary"],
        reason: "summary: 58% absent",
        failure_kinds: {},
        fields: { headline: "Talks resume", summary: "S", why_it_matters: "W" },
      },
    ]);
  });
  const req: RepairRequest = {
    story_id: "S1",
    article_ids: ["A1"],
    failed_fields: ["summary"],
    reason: "r",
    failure_kinds: { summary: "unsupported" },
    fields: { headline: "H", summary: "S", why_it_matters: "W" },
  };
  it("patches only exactly the flagged fields, non-empty and free of ids; merges a split story", async () => {
    expect(applyRepairs([req], { results: [{ story_id: "S1", summary: "Fixed." }] })[0]).toMatchObject({
      status: "recheck_failed",
      patched_fields: { summary: "Fixed." },
    });
    expect(applyRepairs([req], { results: [{ story_id: "S1", summary: "Fixed.", headline: "New" }] })[0]?.status).toBe(
      "guard_failed",
    );
    expect(applyRepairs([req], { results: [{ story_id: "S1", summary: "See (A7)." }] })[0]?.guard).toMatch(
      /internal id/,
    );
    expect(applyRepairs([req], { results: [] })[0]?.guard).toBe("missing from repaired output");
    const two = { ...req, failed_fields: ["headline", "summary"] as ("headline" | "summary")[] };
    expect(
      applyRepairs([two], {
        results: [
          { story_id: "S1", headline: "H2" },
          { story_id: "S1", summary: "S2" },
        ],
      })[0]?.status,
    ).toBe("recheck_failed");
  });
  it("carries failure_kinds for the failed fields, contradicted winning any disagreement", async () => {
    expect(buildRepairRequests(draft, { results: [kindsMatch({ summary: "unsupported" })] })[0]?.failure_kinds).toEqual(
      {
        summary: "unsupported",
      },
    );
    expect(
      buildRepairRequests(draft, {
        results: [
          kindsMatch({ summary: "unsupported" }),
          kindsMatch({ headline: "contradicted", summary: "contradicted" }),
        ],
      })[0]?.failure_kinds,
    ).toEqual({ summary: "contradicted" });
    expect(buildRepairRequests(draft, { results: [kindsMatch({})] })[0]?.failure_kinds).toEqual({});
  });
  it("matches each patch to its own story when two stories cite the same articles", async () => {
    const other: RepairRequest = { ...req, story_id: "S2" };
    const applied = applyRepairs([req, other], {
      results: [
        { story_id: "S2", summary: "Two." },
        { story_id: "S1", summary: "One." },
      ],
    });
    expect(applied.map((a) => [a.story_id, a.patched_fields])).toEqual([
      ["S1", { summary: "One." }],
      ["S2", { summary: "Two." }],
    ]);
    expect(applyRepairs([req, other], { results: [{ story_id: "S2", summary: "Two." }] })[0]?.guard).toBe(
      "missing from repaired output",
    );
  });
  it("sends story_id and failure_kinds in repair_requests.json", async () => {
    const files = repairFiles([req], []);
    expect(files[0]?.[0]).toBe("repair_requests.json");
    expect(JSON.parse(files[0]![1] ?? "{}")).toEqual({ requests: [req] });
  });
  it("keeps a patch only on a passed recheck; a contradictory or missing verdict confirms nothing", async () => {
    const applied = applyRepairs([req], { results: [{ story_id: "S1", summary: "Fixed." }] });
    const scoped = { must_know: [{ ...s("H", ["A1"]), summary: "Fixed." }], should_know: [], preheader: "" };
    expect(
      resolveRepairs(
        applied,
        { results: [{ story_id: "S1", headline: "H", article_ids: ["A1"], pass: true, reason: "ok" }] },
        scoped,
      )[0],
    ).toMatchObject({ status: "repaired", recheck_pass: true });
    expect(
      resolveRepairs(
        applied,
        {
          results: [
            { story_id: "S1", headline: "H", article_ids: ["A1"], pass: true, reason: "ok" },
            { story_id: "S1", headline: "H", article_ids: ["A1"], pass: false, reason: "no" },
          ],
        },
        scoped,
      )[0]?.status,
    ).toBe("recheck_failed");
    expect(resolveRepairs(applied, { results: [] }, scoped)[0]?.status).toBe("recheck_failed");
    expect(
      resolveRepairs(
        applied,
        { results: [{ story_id: "S2", headline: "H", article_ids: ["A1"], pass: true, reason: "ok" }] },
        scoped,
      )[0]?.status,
    ).toBe("recheck_failed");
    expect(
      resolveRepairs(
        applied,
        {
          results: [
            { story_id: "S1", headline: "H", article_ids: ["A1"], pass: true, reason: "ok" },
            { story_id: "S1", headline: "H", article_ids: [], pass: false, reason: "no", failed_fields: ["summary"] },
          ],
        },
        scoped,
      )[0]?.status,
    ).toBe("recheck_failed");
  });
  it("carries the recheck's claims on a confirmed repair, which replace the first check's", async () => {
    const applied = applyRepairs([req], { results: [{ story_id: "S1", summary: "Fixed." }] });
    const scoped = { must_know: [{ ...s("H", ["A1"]), summary: "Fixed." }], should_know: [], preheader: "" };
    const claims = [{ field: "summary" as const, text: "the fix", supported_by: ["A1"] }];
    expect(
      resolveRepairs(
        applied,
        { results: [{ story_id: "S1", headline: "H", article_ids: ["A1"], pass: true, reason: "ok", claims }] },
        scoped,
      )[0]?.claims,
    ).toEqual(claims);
  });
});

const AGENTS = new URL("../../agents/", import.meta.url).pathname;
const ok = (structured: unknown) =>
  ({
    type: "result",
    subtype: "success",
    result: "",
    structured_output: structured,
    total_cost_usd: 0.1,
    usage: {},
    duration_ms: 5,
    is_error: false,
    num_turns: 1,
    session_id: "s",
  }) as unknown as SDKMessage;

function model(opts: { patch?: unknown; recheckPass?: boolean; fail?: Error }): {
  q: SdkQuery;
  calls: string[];
  files: Record<string, Record<string, string>>;
} {
  const calls: string[] = [];
  const files: Record<string, Record<string, string>> = {};
  const q = (({ options }: { prompt: string; options?: Options }) => {
    const isRepair = JSON.stringify(options?.systemPrompt ?? "").includes("correction editor");
    calls.push(isRepair ? "repair" : "recheck");
    if (options?.cwd)
      files[isRepair ? "repair" : "recheck"] = Object.fromEntries(
        readdirSync(options.cwd).map((f) => [f, readFileSync(join(options.cwd!, f), "utf8")]),
      );
    return (function* () {
      yield initMessage(options);
      if (opts.fail) throw opts.fail;
      yield isRepair
        ? ok(opts.patch)
        : ok({
            results: [
              {
                story_id: "S1",
                headline: "Deal signed",
                article_ids: ["A5"],
                pass: opts.recheckPass ?? true,
                reason: "r",
              },
            ],
          });
    })();
  }) as unknown as SdkQuery;
  return { q, calls, files };
}

const angleFail = {
  story_id: "S1",
  headline: "Deal signed",
  article_ids: ["A5"],
  pass: false,
  reason: "summary: Friday absent; reporting_varies: A5 says Thursday",
  failed_fields: ["summary", "reporting_varies"],
  failed_angles: ["A5"],
  failure_kinds: { summary: "unsupported" },
};
const withAngle = { reporting_varies: [{ source: "BBC", angle: "Signed Thursday", bias: "center", article_id: "A5" }] };

async function activitySetup(
  m: { q: SdkQuery },
  signal?: AbortSignal,
  shape: { story?: Record<string, unknown>; result?: Record<string, unknown> } = {},
) {
  const store = new ArtifactStore(await freshDb([300]));
  const csv =
    "article_id,source_id,title,published,summary\nA5,bbc,Deal,2026-09-18,Deal signed on Friday\nA6,bbc,Other,2026-09-18,o\n";
  await store.put(300, "articles_1.csv", csv);
  await store.put(300, "article_index.json", articleIndexFor(csv));
  await store.put(300, "article_fulltext.json", JSON.stringify({ A5: "Deal text", A6: "Other text" }));
  const d0 = await store.put(
    300,
    "draft_s00.json",
    JSON.stringify({
      plan: { index: 0, tier: "must_know", storyIds: ["A5"], contextIds: ["A5"] },
      story: { ...s("Deal signed", ["A5"]), ...shape.story },
    }),
  );
  const report = await store.put(
    300,
    "coherence_report.json",
    JSON.stringify({
      results: [
        shape.result ?? {
          story_id: "S1",
          headline: "Deal signed",
          article_ids: ["A5"],
          pass: false,
          reason: "summary: Friday absent",
          failed_fields: ["summary"],
        },
      ],
    }),
  );
  const act = repairActivity({
    store,
    agentsDir: AGENTS,
    query: m.q,
    maxAttempts: 3,
    ...(signal ? { signal: () => signal } : {}),
  });
  return {
    store,
    run: () => act(300, [d0], report),
    doc: async () => JSON.parse(await store.content(300, REPAIR_OUTPUT)) as ResolutionDoc,
  };
}

describe("repair activity", () => {
  it("repairs, rechecks, and records a repaired verdict", async () => {
    const m = model({
      patch: { results: [{ story_id: "S1", summary: "Deal signed.", action: "deleted_unsupported" }] },
    });
    const { run, doc } = await activitySetup(m);
    await run();
    expect(m.calls).toEqual(["repair", "recheck"]);
    expect((await doc()).results[0]).toMatchObject({
      status: "repaired",
      recheck_pass: true,
      patched_fields: { summary: "Deal signed." },
    });
  });
  it("repair and its recheck see only the cited articles", async () => {
    const m = model({
      patch: { results: [{ story_id: "S1", summary: "Deal signed.", action: "deleted_unsupported" }] },
    });
    const { run } = await activitySetup(m);
    await run();
    for (const call of ["repair", "recheck"]) {
      expect(m.files[call]?.["articles_1.csv"]).toContain("A5,bbc,Deal");
      expect(m.files[call]?.["articles_1.csv"]).not.toContain("A6");
      expect(JSON.parse(m.files[call]?.["article_fulltext.json"] ?? "{}")).toEqual({ A5: "Deal text" });
    }
  });
  it("repairs only the story's own fields beside a failed angle, rechecks without angles, and records the dropped angle", async () => {
    const m = model({ patch: { results: [{ story_id: "S1", summary: "Deal signed." }] } });
    const { run, doc } = await activitySetup(m, undefined, { story: withAngle, result: angleFail });
    await run();
    const sent = m.files["repair"]?.["repair_requests.json"] ?? "{}";
    expect((JSON.parse(sent) as { requests: RepairRequest[] }).requests[0]).toMatchObject({
      story_id: "S1",
      failed_fields: ["summary"],
      failure_kinds: { summary: "unsupported" },
    });
    const rechecked = m.files["recheck"]?.["draft_selections.json"] ?? "{}";
    expect((JSON.parse(rechecked) as Draft).must_know[0]?.reporting_varies).toBeUndefined();
    const d = await doc();
    expect(d.results[0]).toMatchObject({ status: "repaired", patched_fields: { summary: "Deal signed." } });
    expect(d.dropped_angles).toEqual([{ story_id: "S1", article_ids: ["A5"] }]);
  });
  it("an angle failure alone calls no model and records the dropped angle", async () => {
    const m = model({});
    const { run, doc } = await activitySetup(m, undefined, {
      story: withAngle,
      result: { ...angleFail, reason: "reporting_varies: A5 says Thursday", failed_fields: ["reporting_varies"] },
    });
    await run();
    expect(m.calls).toEqual([]);
    expect(await doc()).toMatchObject({ results: [], dropped_angles: [{ story_id: "S1", article_ids: ["A5"] }] });
  });
  it("a failed recheck keeps nothing", async () => {
    const { run, doc } = await activitySetup(
      model({ patch: { results: [{ story_id: "S1", summary: "Deal signed." }] }, recheckPass: false }),
    );
    await run();
    expect((await doc()).results[0]?.status).toBe("recheck_failed");
    expect((await doc()).recheck?.results[0]).toMatchObject({ pass: false, reason: "r" });
  });
  it("an aborted activity rethrows and stores nothing", async () => {
    const ac = new AbortController();
    ac.abort();
    const { store, run } = await activitySetup(model({ fail: new Error("AbortError") }), ac.signal);
    await expect(run()).rejects.toThrow(/AbortError/);
    expect(await store.find(300, REPAIR_OUTPUT)).toBeUndefined();
  });
  it("a fault on the last attempt is recorded as the answer, never as a repair", async () => {
    const { run, doc } = await activitySetup(model({ fail: new Error("529 overloaded") }));
    await run();
    expect((await doc()).fault).toMatch(/529/);
    expect((await doc()).results.every((r) => r.status !== "repaired")).toBe(true);
  });
  it("a cached fault is rerun rather than reused", async () => {
    const first = await activitySetup(model({ fail: new Error("529 overloaded") }));
    await first.run();
    const m2 = model({ patch: { results: [{ story_id: "S1", summary: "Deal signed." }] } });
    const drafts = [(await first.store.find(300, "draft_s00.json"))!];
    const report = (await first.store.find(300, "coherence_report.json"))!;
    await repairActivity({ store: first.store, agentsDir: AGENTS, query: m2.q, maxAttempts: 3 })(300, drafts, report);
    expect(m2.calls).toEqual(["repair", "recheck"]);
    expect((await first.doc()).results[0]?.status).toBe("repaired");
    expect(await first.store.statuses(300, REPAIR_OUTPUT)).toContain("quarantined");
  });
});

describe("repair reuse", () => {
  const patch = { results: [{ story_id: "S1", summary: "Deal signed." }] };
  it("the same draft and report reuse the stored resolution without calling the model", async () => {
    const m = model({ patch });
    const { store, run } = await activitySetup(m);
    const p = await run();
    expect(await store.inputKeyOf(300, REPAIR_OUTPUT)).toMatch(/^[0-9a-f]{64}$/);
    expect(await run()).toEqual(p);
    expect(m.calls).toEqual(["repair", "recheck"]);
  });
  it("a changed cited article runs the repair again and quarantines the old resolution", async () => {
    const m = model({ patch });
    const { store, run } = await activitySetup(m);
    await run();
    await store.replace(300, "article_fulltext.json", JSON.stringify({ A5: "Deal text, amended", A6: "Other text" }));
    await run();
    expect(m.calls).toEqual(["repair", "recheck", "repair", "recheck"]);
    expect(await store.statuses(300, REPAIR_OUTPUT)).toEqual(["quarantined", "current"]);
  });
  it("a resolution stored before input keys existed is reused when it is for the same input and has no fault", async () => {
    const first = await activitySetup(model({ patch }));
    await first.run();
    const text = await first.store.content(300, REPAIR_OUTPUT);
    const m = model({ patch });
    const second = await activitySetup(m);
    await second.store.put(300, REPAIR_OUTPUT, text);
    await second.run();
    expect(m.calls).toEqual([]);
  });
});
