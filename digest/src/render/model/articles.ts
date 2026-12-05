import { ARTICLE_HEADER, type Article } from "../../contracts/article.ts";

export function articleRows(articles: readonly Article[]): Record<string, string>[] {
  return articles.map((a) => {
    const row = {
      article_id: a.id,
      source_id: a.sourceId,
      title: a.ninjs.headlines[0]!.value,
      published: a.ninjs.firstCreated ?? "",
      summary: a.ninjs.descriptions?.[0]?.value ?? "",
    };
    return Object.fromEntries(ARTICLE_HEADER.map((k) => [k, row[k]]));
  });
}
