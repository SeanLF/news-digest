import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse } from "csv-parse/sync";
import { describe, expect, it } from "vitest";
import { ArtifactStore } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { migratedDb } from "../store/test-db.ts";
import { ArticleSchema } from "./article.ts";

const FIXTURE = new URL("../gate/fixtures/run-378/", import.meta.url).pathname;
const SCHEMA = JSON.parse(readFileSync(new URL("./ninjs-schema_3.3.json", import.meta.url), "utf8")) as object;

async function run378() {
  const store = new ArtifactStore(await migratedDb([{ id: 378, runAt: "2026-12-05 10:25:00" }]));
  const index: Record<string, { url: string; source_id: string }> = {};
  for (const name of readdirSync(FIXTURE).toSorted()) {
    const text = readFileSync(join(FIXTURE, name), "utf8");
    if (/^articles_\d+\.csv$/.test(name)) {
      const rows = parse<{ article_id: string; source_id: string }>(text, {
        columns: true,
        skip_empty_lines: true,
        relax_column_count: true,
      });
      for (const r of rows)
        index[r.article_id] = { url: `https://example.org/${r.article_id}`, source_id: r.source_id };
    }
    if (/^articles_\d+\.csv$|^article_fulltext\.json$/.test(name)) await store.put(378, name, text);
  }
  await store.put(378, "article_index.json", JSON.stringify(index));
  return store;
}

describe("article contract", () => {
  it("every article of run 378 validates against the vendored IPTC ninjs 3.3 schema", async () => {
    const articles = await loadCorpus(await run378(), 378);
    expect(articles).toHaveLength(621);
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    ajv.addSchema({}, "https://geojson.org/schema/GeoJSON.json");
    const validate = ajv.compile(SCHEMA);
    const bad = articles.filter((a) => !validate(a.ninjs)).map((a) => [a.id, validate.errors]);
    expect(bad).toEqual([]);
  });
  it("an article with a page byline, genre, publisher and free flag still validates against the IPTC schema", async () => {
    const [a] = await loadCorpus(await run378(), 378);
    const full = ArticleSchema.parse({
      ...a,
      ninjs: {
        ...a!.ninjs,
        by: "Ada, Grace",
        genres: [{ name: "Opinion" }],
        infoSources: [{ name: "The Paper", role: "publisher" }],
      },
      accessibleForFree: false,
    });
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    ajv.addSchema({}, "https://geojson.org/schema/GeoJSON.json");
    const validate = ajv.compile(SCHEMA);
    expect(validate(full.ninjs)).toBe(true);
    expect(full.accessibleForFree).toBe(false);
  });
  it("ArticleSchema rejects a key ninjs does not name", async () => {
    const [a] = await loadCorpus(await run378(), 378);
    expect(ArticleSchema.safeParse({ ...a, ninjs: { ...a!.ninjs, extra: 1 } }).success).toBe(false);
    expect(ArticleSchema.safeParse({ ...a, id: "x1" }).success).toBe(false);
  });
});
