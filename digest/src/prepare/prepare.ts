import { stringify } from "csv-stringify/sync";
import type { Article } from "../contracts/article.ts";
import { TfidfMatcher } from "./dedup.ts";
import { parseArticleId, scrubUrls } from "../contracts/ids.ts";
import { canonicalUrl, dropReadMore, escapeHtml, fitSummary, isSafeUrl, stripHtml, truncate } from "./text.ts";
import { TRUNCATED } from "../contracts/article.ts";
import { wireAgency, wireFromDateline } from "./wire.ts";

export const MAX_TITLE_LENGTH = 500;
export const MAX_SUMMARY_LENGTH = 1500;
export const DEDUP_SIMILARITY_THRESHOLD = 0.8;

export interface Source {
  id: string;
  name: string;
  bias: string;
  factuality: string;
  perspective: string;
}
export interface Fetched {
  title: string;
  url: string;
  published: string | null;
  summary: string | null;
  author?: string | null;
}
export interface IndexEntry {
  url: string;
  source_id: string;
  bias: string;
  original_title: string;
  name: string;
  wire: boolean;
  wire_agency: string | null;
  author?: string;
}
export function indexRow(article: Article, source: Pick<Source, "name" | "bias" | "perspective">): IndexEntry {
  const { ninjs } = article;
  const summary = ninjs.descriptions?.[0]?.value ?? "";
  const wire = source.perspective === "wire_service";
  return {
    url: ninjs.uri,
    source_id: article.sourceId,
    bias: source.bias,
    original_title: ninjs.headlines[0]!.value,
    name: source.name,
    wire,
    wire_agency:
      wireAgency(ninjs.by) ??
      wireFromDateline(article.truncated?.summary ? summary + TRUNCATED : summary) ??
      (wire ? wireAgency(source.name) : null),
    ...(ninjs.by ? { author: ninjs.by } : {}),
  };
}

export interface Prepared {
  articles: Article[];
  index: Record<string, IndexEntry>;
  filtered: { title: string; source_id: string; matched: string; similarity: number }[];
  urlDuplicates: number;
}

export function capAcrossSources<T>(fetched: Map<string, T[]>, limit: number | undefined): Map<string, T[]> {
  const total = [...fetched.values()].reduce((n, rows) => n + rows.length, 0);
  if (limit === undefined || total <= limit) return fetched;
  const kept = new Map<string, T[]>([...fetched.keys()].map((k) => [k, []]));
  let taken = 0;
  for (let depth = 0; taken < limit; depth++)
    for (const [source, rows] of fetched) {
      if (taken === limit) break;
      const row = rows[depth];
      if (row === undefined) continue;
      kept.get(source)!.push(row);
      taken++;
    }
  return new Map([...kept].filter(([, rows]) => rows.length > 0));
}

export function prepareArticles(
  sources: Source[],
  fetched: Map<string, Fetched[]>,
  recentTitles: string[],
  opts: { scrubLinks?: boolean } = {},
): Prepared {
  const scrub = (opts.scrubLinks ?? true) ? scrubUrls : (t: string) => t;
  const matcher = recentTitles.length ? new TfidfMatcher(recentTitles) : undefined;
  const seen = new Set<string>();
  const articles: Article[] = [];
  const index: Record<string, IndexEntry> = {};
  const filtered: Prepared["filtered"] = [];
  let urlDuplicates = 0;
  for (const source of sources)
    for (const a of fetched.get(source.id) ?? []) {
      const url = truncate(a.url ?? "", 2000);
      if (!isSafeUrl(url)) continue;
      const canonical = canonicalUrl(url);
      if (seen.has(canonical)) {
        urlDuplicates++;
        continue;
      }
      seen.add(canonical);
      const title = truncate(escapeHtml(scrub(stripHtml(a.title ?? ""))), MAX_TITLE_LENGTH);
      const fit = fitSummary(dropReadMore(scrub(stripHtml(a.summary ?? ""))), MAX_SUMMARY_LENGTH);
      const summary = escapeHtml(fit.text);
      if (matcher && title) {
        const m = matcher.findMostSimilar(title);
        if (m.score >= DEDUP_SIMILARITY_THRESHOLD) {
          filtered.push({ title, source_id: source.id, matched: m.headline ?? "", similarity: m.score });
          continue;
        }
      }
      const id = `A${articles.length + 1}`;
      const article: Article = {
        id: parseArticleId(id),
        sourceId: source.id,
        ninjs: {
          uri: url,
          altIds: [{ role: "digest-article-id", value: id }],
          headlines: [{ role: "main", value: title }],
          ...(summary ? { descriptions: [{ role: "summary" as const, value: summary }] } : {}),
          ...(a.author ? { by: a.author } : {}),
          ...(a.published ? { firstCreated: a.published } : {}),
        },
        ...(fit.cut ? { truncated: { summary: true as const } } : {}),
      };
      articles.push(article);
      index[id] = indexRow(article, source);
    }
  return { articles, index, filtered, urlDuplicates };
}

export const toCsv = (header: readonly string[], rows: string[][]): string =>
  stringify([[...header], ...rows], { record_delimiter: "\n" });
