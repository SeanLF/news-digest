import { initMessage } from "../runner/fake-init.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import type { SdkQuery } from "../runner/run-stage.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { freshDb } from "../store/test-db.ts";
import { cleanPreheader, preheaderActivity, preheaderLine, truncateOnWordBoundary } from "./preheader.ts";

describe("cleanPreheader", () => {
  it("strips a known label, a list marker and wrapping quotes, keeps the first usable line", async () => {
    expect(cleanPreheader("Preheader: Iran strikes widen; Manila counts quake dead\nsecond")).toBe(
      "Iran strikes widen; Manila counts quake dead",
    );
    expect(cleanPreheader('**Preheader:**\n- "Talks stall in Geneva"')).toBe("Talks stall in Geneva");
    expect(cleanPreheader("```\n```")).toBe("");
  });
  it("never decapitates a lead clause that looks like a label", async () => {
    expect(cleanPreheader("WHO: companies filed 235 lawsuits")).toBe("WHO: companies filed 235 lawsuits");
  });
  it("truncates on a word boundary with an ellipsis, within the cap", async () => {
    expect(truncateOnWordBoundary("alpha beta gamma", 12)).toBe("alpha beta…");
    expect(truncateOnWordBoundary("😀😀😀😀😀", 3)).toBe("😀😀…");
    const long = cleanPreheader("word ".repeat(60));
    expect(long.length).toBeLessThanOrEqual(157);
    expect(long.endsWith("word…")).toBe(true);
  });
});

describe("preheader activity", () => {
  it("sends the headlines by tier, cleans the reply, and stores it", async () => {
    const store = new ArtifactStore(await freshDb([300]));
    const d0 = await store.put(
      300,
      "draft_s00.json",
      JSON.stringify({
        plan: { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1"] },
        story: { headline: "Russia votes", summary: "s", sources: [] },
      }),
    );
    const d1 = await store.put(
      300,
      "draft_s01.json",
      JSON.stringify({
        plan: { index: 1, tier: "should_know", storyIds: ["A2"], contextIds: ["A2"] },
        story: { headline: "Yen jumps", summary: "s", sources: [] },
      }),
    );
    const seen: { prompt?: string; options?: Options } = {};
    const q = (({ prompt, options }: { prompt: string; options?: Options }) => {
      seen.prompt = prompt;
      if (options) seen.options = options;
      return (function* () {
        yield initMessage(options);
        yield {
          type: "result",
          subtype: "success",
          result: "Preheader: Russia votes as the yen jumps",
          total_cost_usd: 0.01,
          usage: {},
          duration_ms: 5,
          is_error: false,
          num_turns: 1,
          session_id: "s",
        } as unknown as SDKMessage;
      })();
    }) as unknown as SdkQuery;
    const p = await preheaderActivity({
      store,
      agentsDir: new URL("../../agents/", import.meta.url).pathname,
      query: q,
    })(300, [d0, d1]);
    expect(preheaderLine(await store.get(p))).toBe("Russia votes as the yen jumps");
    expect(JSON.parse(seen.prompt ?? "{}")).toEqual({
      must_know: [{ headline: "Russia votes" }],
      should_know: [{ headline: "Yen jumps" }],
    });
    expect(seen.options?.tools).toEqual([]);
    const d2 = await store.put(
      300,
      "draft_s02.json",
      JSON.stringify({
        plan: { index: 0, tier: "must_know", storyIds: ["A9"], contextIds: ["A9"] },
        story: { headline: "Deal signed", summary: "s", sources: [] },
      }),
    );
    await preheaderActivity({ store, agentsDir: new URL("../../agents/", import.meta.url).pathname, query: q })(300, [
      d2,
    ]);
    expect(await store.statuses(300, "preheader.json")).toContain("quarantined");
  });
});

async function arrange(headline = "Russia votes") {
  const store = new ArtifactStore(await freshDb([300]));
  const d0 = await store.put(
    300,
    "draft_s00.json",
    JSON.stringify({
      plan: { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1"] },
      story: { headline, summary: "s", sources: [] },
    }),
  );
  const seen = { n: 0 };
  const q = (({ options }: { prompt: string; options?: Options }) => {
    seen.n++;
    return (function* () {
      yield initMessage(options);
      yield {
        type: "result",
        subtype: "success",
        result: "Russia votes today",
        total_cost_usd: 0.01,
        usage: {},
        duration_ms: 5,
        is_error: false,
        num_turns: 1,
        session_id: "s",
      } as unknown as SDKMessage;
    })();
  }) as unknown as SdkQuery;
  const act = preheaderActivity({
    store,
    agentsDir: new URL("../../agents/", import.meta.url).pathname,
    query: q,
  });
  return { store, seen, act, d0 };
}

describe("preheader reuse", () => {
  it("the same headlines reuse the stored line without calling the model", async () => {
    const { store, seen, act, d0 } = await arrange();
    const p = await act(300, [d0]);
    expect(await store.inputKeyOf(300, "preheader.json")).toMatch(/^[0-9a-f]{64}$/);
    expect(await act(300, [d0])).toEqual(p);
    expect(seen.n).toBe(1);
  });
  it("a changed headline runs the model again and quarantines the old line", async () => {
    const { store, seen, act, d0 } = await arrange();
    await act(300, [d0]);
    const changed = await store.replace(
      300,
      "draft_s00.json",
      JSON.stringify({
        plan: { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1"] },
        story: { headline: "Russia votes again", summary: "s", sources: [] },
      }),
    );
    await act(300, [changed]);
    expect(seen.n).toBe(2);
    expect(await store.statuses(300, "preheader.json")).toEqual(["quarantined", "current"]);
  });
  it("a line stored before input keys existed is reused when it matches the headlines", async () => {
    const first = await arrange();
    const p = await first.act(300, [first.d0]);
    const text = await first.store.get(p);
    const second = await arrange();
    const old = await second.store.put(300, "preheader.json", text);
    expect(await second.act(300, [second.d0])).toEqual(old);
    expect(second.seen.n).toBe(0);
  });
});
