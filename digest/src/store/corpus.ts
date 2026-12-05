import { parse } from "csv-parse/sync";
import { z } from "zod";
import { ArticleSchema, TRUNCATED, type Article, type Ninjs } from "../contracts/article.ts";
import { unescapeHtml } from "../prepare/text.ts";
import type { ArtifactStore } from "./artifacts.ts";

interface Row {
  article_id: string;
  source_id: string;
  title: string;
  published: string;
  summary: string;
}
const DANGLING_ENTITY = /&[#a-zA-Z0-9]{0,8}$/;
const legacyText = (s: string): string =>
  unescapeHtml(DANGLING_ENTITY.test(s) ? s.replace(DANGLING_ENTITY, "").trimEnd() : s);
type Index = Record<string, { url: string; author?: string }>;
type Fulltext = Record<string, { text?: string; by?: string; genre?: string; publisher?: string; free?: boolean }>;

function withPage(a: Article, page: Fulltext[string] | undefined): Article {
  if (!page) return a;
  const by = page.by || a.ninjs.by;
  const ninjs: Ninjs = {
    ...a.ninjs,
    ...(page.text ? { bodies: [{ role: "main" as const, contentType: "text/plain" as const, value: page.text }] } : {}),
    ...(by ? { by } : {}),
    ...(page.genre ? { genres: [{ name: page.genre }] } : {}),
    ...(page.publisher ? { infoSources: [{ name: page.publisher, role: "publisher" as const }] } : {}),
  };
  return ArticleSchema.parse({
    ...a,
    ninjs,
    ...(typeof page.free === "boolean" ? { accessibleForFree: page.free } : {}),
  });
}

export async function hasCorpus(store: ArtifactStore, runId: number): Promise<boolean> {
  const names = await store.names(runId);
  return names.includes("corpus.json") || names.includes("article_index.json");
}

export async function loadCorpus(
  store: ArtifactStore,
  runId: number,
  opts: { fulltext?: boolean } = {},
): Promise<Article[]> {
  const names = await store.names(runId);
  const fulltext =
    (opts.fulltext ?? true) && names.includes("article_fulltext.json")
      ? (JSON.parse(await store.content(runId, "article_fulltext.json")) as Fulltext)
      : {};
  if (names.includes("corpus.json"))
    return z
      .array(ArticleSchema)
      .parse(JSON.parse(await store.content(runId, "corpus.json")))
      .map((a) => withPage(a, fulltext[a.id]));
  const csvs = names
    .flatMap((n) => {
      const m = /^articles_(\d+)\.csv$/.exec(n);
      return m ? [{ n, k: Number(m[1]) }] : [];
    })
    .toSorted((a, b) => a.k - b.k);
  if (csvs.length === 0) throw new Error(`run ${runId} has no articles_N.csv`);
  if (!names.includes("article_index.json")) throw new Error(`run ${runId} has no article_index.json`);
  const index = JSON.parse(await store.content(runId, "article_index.json")) as Index;
  const articles: Article[] = [];
  for (const { n } of csvs) {
    const rows = parse<Row>(await store.content(runId, n), {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
    for (const r of rows) {
      const entry = index[r.article_id];
      if (!entry) throw new Error(`article ${r.article_id} has no entry in article_index.json`);
      const marked = r.summary.endsWith(TRUNCATED);
      const summary = legacyText(marked ? r.summary.slice(0, -TRUNCATED.length) : r.summary);
      const ninjs: Ninjs = {
        uri: entry.url,
        altIds: [{ role: "digest-article-id", value: r.article_id }],
        headlines: [{ role: "main", value: legacyText(r.title) }],
        ...(summary ? { descriptions: [{ role: "summary" as const, value: summary }] } : {}),
        ...(entry.author ? { by: entry.author } : {}),
        ...(r.published ? { firstCreated: r.published } : {}),
      };
      articles.push(
        withPage(
          ArticleSchema.parse({
            id: r.article_id,
            sourceId: r.source_id,
            ninjs,
            ...(marked ? { truncated: { summary: true } } : {}),
          }),
          fulltext[r.article_id],
        ),
      );
    }
  }
  return articles;
}
