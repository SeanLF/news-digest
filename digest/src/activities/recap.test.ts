import { initMessage } from "../runner/fake-init.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import type { SdkQuery } from "../runner/run-stage.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { freshDb } from "../store/test-db.ts";
import { recapActivity, RECAP_INPUT, RECAP_OUTPUT } from "./recap.ts";

const AGENTS = new URL("../../agents/", import.meta.url).pathname;

function fakeQuery(text: string, calls: { n: number; prompt?: string; options?: Options }): SdkQuery {
  return (({ prompt, options }: { prompt: string; options?: Options }) => {
    calls.n++;
    calls.prompt = prompt;
    if (options) calls.options = options;
    return (function* () {
      yield initMessage(options);
      yield {
        type: "result",
        subtype: "success",
        result: text,
        total_cost_usd: 0.01,
        usage: {},
        duration_ms: 5,
        is_error: false,
        num_turns: 1,
        session_id: "s",
      } as unknown as SDKMessage;
    })();
  }) as unknown as SdkQuery;
}

async function setup(recapText = "A quiet week of steady themes.") {
  const store = new ArtifactStore(await freshDb([300]));
  await store.put(300, RECAP_INPUT, "title,date\nTalks resume,2026-09-17\n");
  const calls: { n: number; prompt?: string; options?: Options } = { n: 0 };
  const beats: number[] = [];
  const recap = recapActivity({
    store,
    agentsDir: AGENTS,
    query: fakeQuery(recapText, calls),
    heartbeat: () => beats.push(1),
  });
  return { store, calls, beats, recap };
}

describe("recap activity", () => {
  it("produces recap.txt from the titles CSV inline, with no tools, on the run's date, and heartbeats", async () => {
    const { store, calls, beats, recap } = await setup();
    const p = await recap(300);
    expect(p.name).toBe(RECAP_OUTPUT);
    expect(await store.get(p)).toBe("A quiet week of steady themes.");
    expect(calls.n).toBe(1);
    expect(calls.prompt).toContain("Talks resume,2026-09-17");
    expect(calls.options?.tools).toEqual([]);
    expect(calls.options?.model).toBe("claude-haiku-5-5");
    expect(calls.options?.systemPrompt).not.toContain("Read tool");
    expect(beats.length).toBe(4);
  });
  it("with no digest in the week before the run, writes a recap that says so, without a model call", async () => {
    const store = new ArtifactStore(await freshDb([300]));
    await store.put(300, "article_index.json", "{}");
    const calls: { n: number; prompt?: string; options?: Options } = { n: 0 };
    const recap = recapActivity({ store, agentsDir: AGENTS, query: fakeQuery("unused", calls) });
    const p = await recap(300);
    expect(await store.get(p)).toMatch(/no digest/i);
    expect(calls.n).toBe(0);
  });
  it("still refuses when prepare has not run at all", async () => {
    const store = new ArtifactStore(await freshDb([300]));
    const recap = recapActivity({ store, agentsDir: AGENTS, query: fakeQuery("unused", { n: 0 }) });
    await expect(recap(300)).rejects.toThrow(/prepare has not run/);
  });
  it("is idempotent on output: a valid archived recap is returned without a model call", async () => {
    const { store, calls, recap } = await setup();
    const first = await recap(300);
    expect(await recap(300)).toEqual(first);
    expect(calls.n).toBe(1);
    expect(await store.find(300, RECAP_OUTPUT)).toEqual(first);
  });
  it("quarantines an archived recap that fails the validator and produces a fresh one", async () => {
    const { store, calls, recap } = await setup();
    await store.put(300, RECAP_OUTPUT, "   ");
    const p = await recap(300);
    expect(await store.get(p)).toBe("A quiet week of steady themes.");
    expect(await store.statuses(300, RECAP_OUTPUT)).toContain("quarantined");
    expect(calls.n).toBe(1);
  });
  it("force replaces a valid archived recap with a fresh sample", async () => {
    const { store, calls, recap } = await setup();
    await store.put(300, RECAP_OUTPUT, "the old recap");
    const p = await recap(300, true);
    expect(await store.get(p)).toBe("A quiet week of steady themes.");
    expect(calls.n).toBe(1);
  });
  it("refuses titles that carry a URL", async () => {
    const store = new ArtifactStore(await freshDb([300]));
    await store.put(300, RECAP_INPUT, "title,date\nSee https://example.com/x,2026-09-17\n");
    const calls = { n: 0 };
    await expect(recapActivity({ store, agentsDir: AGENTS, query: fakeQuery("x", calls) })(300)).rejects.toThrow(/URL/);
    expect(calls.n).toBe(0);
  });
  it("a missing input is a non-retryable failure, and an empty model reply stores nothing", async () => {
    const { store: s2, recap: r2 } = await setup("   ");
    await expect(r2(300)).rejects.toThrow(/empty recap/);
    expect(await s2.find(300, RECAP_OUTPUT)).toBeUndefined();
    const store = new ArtifactStore(await freshDb([301]));
    const recap = recapActivity({ store, agentsDir: AGENTS, query: fakeQuery("x", { n: 0 }) });
    await expect(recap(301)).rejects.toMatchObject({ nonRetryable: true, type: "MissingInput" });
  });
});

describe("recap reuse", () => {
  it("records the input key, and a changed titles file runs the model again and quarantines the old recap", async () => {
    const { store, calls, recap } = await setup();
    await recap(300);
    expect(await store.inputKeyOf(300, RECAP_OUTPUT)).toMatch(/^[0-9a-f]{64}$/);
    await store.replace(300, RECAP_INPUT, "title,date\nTalks resume,2026-09-17\nYen jumps,2026-09-18\n");
    await recap(300);
    expect(calls.n).toBe(2);
    expect(await store.statuses(300, RECAP_OUTPUT)).toEqual(["quarantined", "current"]);
  });
  it("a recap stored before input keys existed is reused when it is not empty", async () => {
    const { store, calls, recap } = await setup();
    const old = await store.put(300, RECAP_OUTPUT, "an older recap");
    expect(await recap(300)).toEqual(old);
    expect(calls.n).toBe(0);
  });
});
