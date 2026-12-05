import { describe, expect, it } from "vitest";
import { ArtifactStore } from "../store/artifacts.ts";
import { openDb } from "../store/db.ts";
import { freshDb } from "../store/test-db.ts";
import { prepareActivity } from "./prepare.ts";

describe("prepare activity", () => {
  it("writes corpus.json and returns it as the articles pointer, with no articles_N.csv or article_index.json", async () => {
    const dbUrl = await freshDb([300]);
    const store = new ArtifactStore(dbUrl);
    await store.put(300, "sources.csv", "id,name,bias,factuality,perspective\nbbc,BBC,center,high,national\n");
    await openDb(dbUrl).run(
      "INSERT INTO articles (run_id, source_id, title, url, published_raw, summary) VALUES (300, 'bbc', 'Vote', 'https://bbc.co.uk/a', '2026-09-18', 'Count')",
    );
    const result = await prepareActivity({ store, dbUrl })(300, []);
    expect(result).toEqual({
      articles: [expect.objectContaining({ runId: 300, name: "corpus.json" })],
    });
    const names = await store.names(300);
    expect(names).toContain("corpus.json");
    expect(names.filter((n) => /^articles_\d+\.csv$|^article_index\.json$/.test(n))).toEqual([]);
  });
});
