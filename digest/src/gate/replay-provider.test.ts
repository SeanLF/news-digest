import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArtifactStore } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { articleIndexFor, migratedDb } from "../store/test-db.ts";
import ReplayProvider, { applyPlantsToStore, OUTPUT } from "./replay-provider.ts";
import { agentsWith } from "./agent-overrides.ts";

describe("replay provider", () => {
  it("mode repair compares against the stored repair resolution and takes no plants", () => {
    expect(OUTPUT.repair).toBe("repair_resolution.json");
    expect(new ReplayProvider({ config: { mode: "repair" } }).id()).toBe("replay:repair");
    expect(() => new ReplayProvider({ config: { mode: "repair", plants: "x.json" } })).toThrow(
      /only for mode attribute/,
    );
  });
  it("mode write takes a stories config and no plants, and mode threads compares against the stored installments", () => {
    expect(OUTPUT.threads).toBe("thread_installments.json");
    expect([
      new ReplayProvider({ config: { mode: "write", stories: 2 } }).id(),
      new ReplayProvider({ config: { mode: "threads" } }).id(),
    ]).toEqual(["replay:write", "replay:threads"]);
    expect(() => new ReplayProvider({ config: { mode: "select", stories: 2 } })).toThrow(/only for mode write/);
    expect(() => new ReplayProvider({ config: { mode: "write", stories: 2, plants: "x.json" } })).toThrow(
      /only for mode attribute/,
    );
  });
  it("an override naming an unknown stage leaves no copied directory behind", () => {
    const parent = mkdtempSync(join(tmpdir(), "overrides-test-"));
    try {
      expect(() =>
        agentsWith(new URL("../../agents/", import.meta.url).pathname, { selekt: { effort: "high" } }, parent),
      ).toThrow(/selekt/);
      expect(readdirSync(parent)).toEqual([]);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
  it("plants are stored back under a legacy run's CSV and fulltext names", async () => {
    const csv = "article_id,source_id,title,published,summary\nA1,s,Old,,os\nA2,s,Donor,,ds\n";
    const store = new ArtifactStore(await migratedDb([{ id: 378, runAt: "2026-12-05 10:25:00" }]));
    await store.put(378, "articles_1.csv", csv);
    await store.put(378, "article_index.json", articleIndexFor(csv));
    await store.put(
      378,
      "article_fulltext.json",
      JSON.stringify({ A1: { text: "old body" }, A2: { text: "donor body" } }),
    );
    await applyPlantsToStore(store, 378, [
      { story_id: "S1", field: "summary", text: "c", article_id: "A1", donor_id: "A2" },
    ]);
    expect(await store.names(378)).toEqual(["article_fulltext.json", "article_index.json", "articles_1.csv"]);
    const a1 = (await loadCorpus(store, 378))[0]!;
    expect([a1.ninjs.headlines[0]!.value, a1.ninjs.descriptions?.[0]?.value, a1.ninjs.bodies?.[0]?.value]).toEqual([
      "Donor",
      "ds",
      "donor body",
    ]);
  });
});
