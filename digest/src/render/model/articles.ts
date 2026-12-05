import { stringify } from "csv-stringify/sync";
import { ARTICLE_HEADER, TRUNCATED, type Article } from "../../contracts/article.ts";

export const MAX_TOKENS_PER_FILE = 10_000;

const estimateTokens = (text: string): number => Math.floor(Array.from(text).length / 4);

export function modelSummary(a: Article): string {
  return (a.ninjs.descriptions?.[0]?.value ?? "") + (a.truncated?.summary ? TRUNCATED : "");
}

export function articleRows(articles: readonly Article[]): Record<string, string>[] {
  return articles.map((a) => {
    const row = {
      article_id: a.id,
      source_id: a.sourceId,
      title: a.ninjs.headlines[0]!.value,
      published: a.ninjs.firstCreated ?? "",
      summary: modelSummary(a),
    };
    return Object.fromEntries(ARTICLE_HEADER.map((k) => [k, row[k]]));
  });
}

export function articleFiles(articles: readonly Article[]): Map<string, string> {
  const files = new Map<string, string>();
  const write = (rows: string[][]) =>
    files.set(`articles_${files.size + 1}.csv`, stringify([[...ARTICLE_HEADER], ...rows], { record_delimiter: "\n" }));
  let current: string[][] = [];
  let tokens = 0;
  for (const r of articleRows(articles)) {
    const row = ARTICLE_HEADER.map((k) => r[k]!);
    const t = estimateTokens(row.join(","));
    if (tokens + t > MAX_TOKENS_PER_FILE && current.length) {
      write(current);
      current = [];
      tokens = 0;
    }
    current.push(row);
    tokens += t;
  }
  if (current.length) write(current);
  return files;
}
