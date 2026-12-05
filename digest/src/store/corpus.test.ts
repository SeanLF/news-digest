import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "csv-parse/sync";
import { describe, expect, it } from "vitest";
import { indexRow, type Source } from "../prepare/prepare.ts";
import { articleFiles } from "../render/model/articles.ts";
import { ArtifactStore } from "./artifacts.ts";
import { loadCorpus } from "./corpus.ts";
import { migratedDb } from "./test-db.ts";

const HEADER = "article_id,source_id,title,published,summary";
const INDEX = {
  A1: { url: "https://example.org/1" },
  A2: { url: "https://example.org/2" },
  A3: { url: "https://example.org/3" },
};

async function storeWith(files: Record<string, string>): Promise<ArtifactStore> {
  const store = new ArtifactStore(await migratedDb([{ id: 1, runAt: "2026-12-05 10:25:00" }]));
  for (const [name, content] of Object.entries(files)) await store.put(1, name, content);
  return store;
}

describe("loadCorpus", () => {
  it("reads articles_N.csv files in numeric N order, then row order", async () => {
    const store = await storeWith({
      "articles_10.csv": `${HEADER}\nA3,c,Three,,\n`,
      "articles_2.csv": `${HEADER}\nA2,b,Two,,\nA1,a,One,,\n`,
      "article_index.json": JSON.stringify(INDEX),
    });
    expect((await loadCorpus(store, 1)).map((a) => a.id)).toEqual(["A2", "A1", "A3"]);
  });
  it("adds descriptions, bodies and firstCreated only when the stored value is non-empty", async () => {
    const store = await storeWith({
      "articles_1.csv": `${HEADER}\nA1,a,"One, again",2026-12-05T10:00:00+00:00,A summary\nA2,b,Two,,\n`,
      "article_index.json": JSON.stringify(INDEX),
      "article_fulltext.json": JSON.stringify({ A1: { text: "Full  text\n" }, A2: { text: "" } }),
    });
    const [a1, a2] = await loadCorpus(store, 1);
    expect(a1).toEqual({
      id: "A1",
      sourceId: "a",
      ninjs: {
        uri: "https://example.org/1",
        altIds: [{ role: "digest-article-id", value: "A1" }],
        headlines: [{ role: "main", value: "One, again" }],
        descriptions: [{ role: "summary", value: "A summary" }],
        bodies: [{ role: "main", contentType: "text/plain", value: "Full  text\n" }],
        firstCreated: "2026-12-05T10:00:00+00:00",
      },
    });
    expect(a2!.ninjs).toEqual({
      uri: "https://example.org/2",
      altIds: [{ role: "digest-article-id", value: "A2" }],
      headlines: [{ role: "main", value: "Two" }],
    });
  });
  it("sets by from the index entry's author, and leaves it absent without one", async () => {
    const store = await storeWith({
      "articles_1.csv": `${HEADER}\nA1,a,One,,\nA2,b,Two,,\nA3,c,Three,,\n`,
      "article_index.json": JSON.stringify({
        ...INDEX,
        A1: { url: "https://example.org/1", author: "Jane Doe" },
        A3: { url: "https://example.org/3", author: "" },
      }),
    });
    expect((await loadCorpus(store, 1)).map((a) => a.ninjs.by)).toEqual(["Jane Doe", undefined, undefined]);
  });
  it("takes the page's by over the feed's, and maps genre, publisher and free", async () => {
    const store = await storeWith({
      "articles_1.csv": `${HEADER}\nA1,a,One,,\nA2,b,Two,,\nA3,c,Three,,\n`,
      "article_index.json": JSON.stringify({
        ...INDEX,
        A1: { url: "https://example.org/1", author: "Feed Author" },
        A2: { url: "https://example.org/2", author: "Feed Author" },
      }),
      "article_fulltext.json": JSON.stringify({
        A1: { text: "Body", by: "Page Author", genre: "Opinion", publisher: "The Paper", free: false },
        A2: { text: "Body", free: true },
      }),
    });
    const [a1, a2, a3] = await loadCorpus(store, 1);
    expect(a1!.ninjs.by).toBe("Page Author");
    expect(a1!.ninjs.genres).toEqual([{ name: "Opinion" }]);
    expect(a1!.ninjs.infoSources).toEqual([{ name: "The Paper", role: "publisher" }]);
    expect(a1!.accessibleForFree).toBe(false);
    expect(a2!.ninjs.by).toBe("Feed Author");
    expect(a2!.ninjs.genres).toBeUndefined();
    expect(a2!.accessibleForFree).toBe(true);
    expect(a3!.accessibleForFree).toBeUndefined();
  });
  it("loads without full text when article_fulltext.json is absent", async () => {
    const store = await storeWith({
      "articles_1.csv": `${HEADER}\nA1,a,One,,s\n`,
      "article_index.json": JSON.stringify(INDEX),
    });
    expect((await loadCorpus(store, 1))[0]!.ninjs.bodies).toBeUndefined();
  });
  it("throws naming the article id when article_index.json has no entry for it", async () => {
    const store = await storeWith({
      "articles_1.csv": `${HEADER}\nA7,a,Seven,,\n`,
      "article_index.json": JSON.stringify(INDEX),
    });
    await expect(loadCorpus(store, 1)).rejects.toThrow("A7");
  });
  it("throws when there is no articles_N.csv or no article_index.json", async () => {
    await expect(loadCorpus(await storeWith({ "article_index.json": "{}" }), 1)).rejects.toThrow("articles_N.csv");
    await expect(loadCorpus(await storeWith({ "articles_1.csv": `${HEADER}\n` }), 1)).rejects.toThrow(
      "article_index.json",
    );
  });
});

const RUN_378 = new URL("../gate/fixtures/run-378/", import.meta.url).pathname;

async function legacy(): Promise<ArtifactStore> {
  const store = new ArtifactStore(await migratedDb([{ id: 378, runAt: "2026-12-05 10:25:00" }]));
  for (const name of readdirSync(RUN_378).toSorted())
    await store.put(378, name, readFileSync(join(RUN_378, name), "utf8"));
  return store;
}

describe("loadCorpus on run 378", () => {
  it("gives the same articles from corpus.json as from the legacy artifacts", async () => {
    const store = await legacy();
    const fromLegacy = await loadCorpus(store, 378);
    const fulltext = JSON.parse(await store.content(378, "article_fulltext.json")) as Record<string, unknown>;
    const bare = fromLegacy.map((a) => ({
      ...a,
      ninjs: { ...a.ninjs, bodies: undefined, genres: undefined, infoSources: undefined },
      accessibleForFree: undefined,
    }));
    const other = new ArtifactStore(await migratedDb([{ id: 378, runAt: "2026-12-05 10:25:00" }]));
    await other.put(378, "corpus.json", JSON.stringify(bare));
    await other.put(378, "article_fulltext.json", JSON.stringify(fulltext));
    expect(await loadCorpus(other, 378)).toEqual(fromLegacy);
  });
  it("renders back to the stored articles_N.csv files byte for byte, but for the two summaries the old pipeline cut inside an entity", async () => {
    const files = articleFiles(await loadCorpus(await legacy(), 378));
    const stored = readdirSync(RUN_378).filter((n) => /^articles_\d+\.csv$/.test(n));
    expect([...files.keys()].toSorted()).toEqual(stored.toSorted());
    for (const [name, csv] of files)
      expect(csv).toBe(readFileSync(join(RUN_378, name), "utf8").replaceAll(/ ?&quo"\n/g, '"\n'));
  });
  it("a legacy summary cut inside an entity loads without the fragment", async () => {
    const store = new ArtifactStore(await migratedDb([{ id: 378, runAt: "2026-12-05 10:25:00" }]));
    await store.put(
      378,
      "articles_1.csv",
      'article_id,source_id,title,published,summary\nA1,bbc,Cut &amp; done,,"it&#x27;s &quot;fine&quot; &quo"\nA2,bbc,T,,"whole &amp;"\nA3,bbc,T,,"tail &#x2 [truncated]"\n',
    );
    await store.put(
      378,
      "article_index.json",
      JSON.stringify({ A1: { url: "u1" }, A2: { url: "u2" }, A3: { url: "u3" } }),
    );
    const [a1, a2, a3] = await loadCorpus(store, 378);
    expect(a1!.ninjs.descriptions![0]!.value).toBe('it\'s "fine"');
    expect(a1!.ninjs.headlines[0]!.value).toBe("Cut & done");
    expect(a2!.ninjs.descriptions![0]!.value).toBe("whole &");
    expect(a3!.ninjs.descriptions![0]!.value).toBe("tail");
  });
  it("derives every row of the stored article_index.json from the articles and the run's sources.csv", async () => {
    const store = await legacy();
    const stored = JSON.parse(await store.content(378, "article_index.json")) as Record<string, unknown>;
    const catalogue = new Map(
      parse<Source>(await store.content(378, "sources.csv"), { columns: true, skip_empty_lines: true }).map((s) => [
        s.id,
        s,
      ]),
    );
    const derived = Object.fromEntries(
      (await loadCorpus(store, 378, { fulltext: false })).map((a) => [a.id, indexRow(a, catalogue.get(a.sourceId)!)]),
    );
    expect(Object.keys(derived)).toEqual(Object.keys(stored));
    expect(Object.keys(derived).length).toBeGreaterThan(100);
    expect(derived).toEqual(stored);
  });
});
