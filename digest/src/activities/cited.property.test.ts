import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ARTICLE_HEADER } from "../contracts/article.ts";
import type { StoryPlan } from "../contracts/plan.ts";
import { articleRows } from "../render/model/articles.ts";
import { writeFiles } from "../render/model/write.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { openDb } from "../store/db.ts";
import { migratedDb } from "../store/test-db.ts";
import { FULLTEXT, citedCorpus } from "./cited.ts";

const cell = fc.string({
  unit: fc.constantFrom("a", "b", " ", ",", '"', "'", "\n", "\r", "\t", ".", "é", ";", "-"),
  maxLength: 30,
});
const article = fc.record({
  source_id: fc.constantFrom("bbc", "npr", "dw"),
  title: cell,
  published: fc.option(fc.constantFrom("2026-12-05T10:00:00+00:00", "2026-12-04"), { nil: "" }),
  summary: cell,
  body: fc.option(cell, { nil: undefined }),
});
const scenario = fc
  .record({
    articles: fc.array(article, { minLength: 1, maxLength: 20 }),
    withFulltext: fc.boolean(),
  })
  .chain((s) =>
    fc.record({
      articles: fc.constant(s.articles),
      withFulltext: fc.constant(s.withFulltext),
      picked: fc.subarray(
        s.articles.map((_, i) => `A${i + 1}`),
        { minLength: 0 },
      ),
    }),
  );

const parseRows = (csv: string | undefined) =>
  parse(csv ?? "", { columns: true, skip_empty_lines: true, relax_column_count: true });

describe("WRITE and COHERENCE/REPAIR corpus views", () => {
  it("show the same articles_1.csv rows and the same article_fulltext.json for any corpus and any id subset", async () => {
    const key = await migratedDb();
    const db = openDb(key);
    const store = new ArtifactStore(key);
    let run = 0;
    await fc.assert(
      fc.asyncProperty(scenario, async ({ articles, withFulltext, picked }) => {
        const runId = ++run;
        await db.run("INSERT INTO runs (id, started_at) VALUES ($1, $2)", [runId, "2026-12-05 10:25:00"]);
        const rows = articles.map((a, i) => ({
          article_id: `A${i + 1}`,
          source_id: a.source_id,
          title: a.title,
          published: a.published,
          summary: a.summary,
        }));
        await store.put(runId, "articles_1.csv", stringify(rows, { header: true, columns: [...ARTICLE_HEADER] }));
        await store.put(
          runId,
          "article_index.json",
          JSON.stringify(
            Object.fromEntries(rows.map((r) => [r.article_id, { url: `https://example.org/${r.article_id}` }])),
          ),
        );
        if (withFulltext)
          await store.put(
            runId,
            FULLTEXT,
            JSON.stringify(
              Object.fromEntries(
                articles.flatMap((a, i) => (a.body === undefined ? [] : [[`A${i + 1}`, { text: a.body }]])),
              ),
            ),
          );

        const ids = new Set(picked);
        const plan: StoryPlan = { index: 0, tier: "must_know", storyIds: picked.slice(0, 1), contextIds: picked };
        const corpus = await loadCorpus(store, runId);
        const fulltext = withFulltext
          ? (JSON.parse(await store.content(runId, FULLTEXT)) as Record<string, unknown>)
          : undefined;
        const write = Object.fromEntries(
          writeFiles({
            selected: { must_know: [], should_know: [] },
            plan,
            header: [...ARTICLE_HEADER],
            rows: articleRows(corpus),
            ...(fulltext ? { fulltext } : {}),
            shared: new Map(),
          }),
        );
        const cited = Object.fromEntries(await citedCorpus(store, runId, ids));

        expect(parseRows(write["articles_1.csv"])).toEqual(parseRows(cited["articles_1.csv"]));
        expect(write["article_fulltext.json"] === undefined).toBe(cited[FULLTEXT] === undefined);
        if (write["article_fulltext.json"] !== undefined)
          expect(JSON.parse(write["article_fulltext.json"])).toEqual(JSON.parse(cited[FULLTEXT]!));
      }),
      { numRuns: 25 },
    );
  });
});
