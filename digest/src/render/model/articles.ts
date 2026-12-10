import { stringify } from "csv-stringify/sync";
import { z } from "zod";
import { escapeHtml } from "../../prepare/text.ts";
import { ARTICLE_HEADER, ArticleSchema, TRUNCATED, type Article } from "../../contracts/article.ts";

export const MAX_TOKENS_PER_FILE = 10_000;

const estimateTokens = (text: string): number => Math.floor(Array.from(text).length / 4);

export function modelSummary(a: Article): string {
  return escapeHtml(a.ninjs.descriptions?.[0]?.value ?? "") + (a.truncated?.summary ? TRUNCATED : "");
}

export function articleRows(articles: readonly Article[]): Record<string, string>[] {
  return articles.map((a) => {
    const row = {
      article_id: a.id,
      source_id: a.sourceId,
      title: escapeHtml(a.ninjs.headlines[0]!.value),
      published: a.ninjs.firstCreated ?? "",
      summary: modelSummary(a),
    };
    return Object.fromEntries(ARTICLE_HEADER.map((k) => [k, row[k]]));
  });
}

export function articleFiles(
  articles: readonly Article[],
  columns: readonly (typeof ARTICLE_HEADER)[number][] = ARTICLE_HEADER,
): Map<string, string> {
  const files = new Map<string, string>();
  const write = (rows: string[][]) =>
    files.set(`articles_${files.size + 1}.csv`, stringify([[...columns], ...rows], { record_delimiter: "\n" }));
  let current: string[][] = [];
  let tokens = 0;
  for (const r of articleRows(articles)) {
    const row = columns.map((k) => r[k]!);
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

const CSV_NAME = /^articles_(\d+)\.csv$/;

export function storedArticleCsvs(files: Readonly<Record<string, string>>): [string, string][] {
  const corpus = files["corpus.json"];
  if (corpus !== undefined) return [...articleFiles(z.array(ArticleSchema).parse(JSON.parse(corpus)))];
  return Object.keys(files)
    .filter((n) => CSV_NAME.test(n))
    .toSorted((a, b) => Number(CSV_NAME.exec(a)![1]) - Number(CSV_NAME.exec(b)![1]))
    .map((n): [string, string] => [n, files[n]!]);
}
