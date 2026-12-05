import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArtifactStore } from "../store/artifacts.ts";
import { migratedDb } from "../store/test-db.ts";
import { captureStageInputs } from "./stage-inputs.ts";
import { sameStory } from "./story-match.ts";

const AGENTS = new URL("../../agents/", import.meta.url).pathname;
const FIXTURE = new URL("./fixtures/run-378/", import.meta.url).pathname;

function withStoryIdsFromDrafts(results: Record<string, unknown>[]): Record<string, unknown>[] {
  const stories = readdirSync(FIXTURE)
    .filter((n) => /^draft_s\d+\.json$/.test(n))
    .map((n) => {
      const { plan, story } = JSON.parse(readFileSync(join(FIXTURE, n), "utf8")) as {
        plan: { index: number };
        story: { headline: string; sources: { article_id: string }[] };
      };
      return { ...story, story_id: `S${plan.index + 1}` };
    });
  return results.map((r) => ({ story_id: stories.find((s) => sameStory(r, s))?.story_id, ...r }));
}

function failFirstSummary(path: string): unknown {
  const report = JSON.parse(readFileSync(path, "utf8")) as { results: Record<string, unknown>[] };
  const [first, ...rest] = withStoryIdsFromDrafts(report.results);
  return {
    results: [
      {
        ...first,
        pass: false,
        reason: "summary: unsupported",
        failed_fields: ["summary"],
        failure_kinds: { summary: "unsupported" },
      },
      ...rest,
    ],
  };
}

async function run378(): Promise<Map<string, string>> {
  const store = new ArtifactStore(await migratedDb([{ id: 378, runAt: "2026-12-05 10:25:00" }]));
  for (const name of readdirSync(FIXTURE).toSorted())
    await store.put(378, name, readFileSync(join(FIXTURE, name), "utf8"));
  return captureStageInputs(
    store,
    378,
    AGENTS,
    JSON.stringify(failFirstSummary(join(FIXTURE, "coherence_report.json"))),
  );
}

describe("what SELECT, WRITE, COHERENCE and REPAIR receive on run 378 (REPAIR on its report with the first summary failed, since none failed)", () => {
  it("every model call's system prompt, message and files match the snapshot: a refactor leaves them byte-identical", async () => {
    const calls = await run378();
    expect([...calls.keys()]).toMatchSnapshot();
    for (const [name, text] of calls) await expect(text).toMatchFileSnapshot(`./fixtures/run-378.inputs/${name}.txt`);
  });
  it("capturing twice gives the same bytes, so the snapshot holds no date, path or ordering that drifts", async () => {
    expect(await run378()).toEqual(await run378());
  });
});
