import { stringify } from "csv-stringify/sync";
import { TfidfMatcher } from "./dedup.ts";
import { scrubUrls } from "../contracts/ids.ts";
import {
  canonicalUrl,
  dropReadMore,
  escapeHtml,
  estimateTokens,
  fitSummary,
  isSafeUrl,
  stripHtml,
  truncate,
} from "./text.ts";
import { wireAgency, wireFromDateline } from "./wire.ts";

export const MAX_TITLE_LENGTH = 500;
export const MAX_SUMMARY_LENGTH = 1500;
export const MAX_TOKENS_PER_FILE = 10_000;
export const DEDUP_SIMILARITY_THRESHOLD = 0.8;
export const ARTICLE_HEADER = ["article_id", "source_id", "title", "published", "summary"] as const;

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
}
export interface Prepared {
  files: { name: string; rows: string[][] }[];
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
  const rows: string[][] = [];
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
      const summary = escapeHtml(fitSummary(dropReadMore(scrub(stripHtml(a.summary ?? ""))), MAX_SUMMARY_LENGTH));
      if (matcher && title) {
        const m = matcher.findMostSimilar(title);
        if (m.score >= DEDUP_SIMILARITY_THRESHOLD) {
          filtered.push({ title, source_id: source.id, matched: m.headline ?? "", similarity: m.score });
          continue;
        }
      }
      const id = `A${rows.length + 1}`;
      const wire = source.perspective === "wire_service";
      index[id] = {
        url,
        source_id: source.id,
        bias: source.bias,
        original_title: title,
        name: source.name,
        wire,
        wire_agency: wireAgency(a.author) ?? wireFromDateline(summary) ?? (wire ? wireAgency(source.name) : null),
      };
      rows.push([id, source.id, title, a.published ?? "", summary]);
    }
  const files: Prepared["files"] = [];
  let current: string[][] = [];
  let tokens = 0;
  for (const row of rows) {
    const t = estimateTokens(row.join(","));
    if (tokens + t > MAX_TOKENS_PER_FILE && current.length) {
      files.push({ name: `articles_${files.length + 1}.csv`, rows: current });
      current = [];
      tokens = 0;
    }
    current.push(row);
    tokens += t;
  }
  if (current.length) files.push({ name: `articles_${files.length + 1}.csv`, rows: current });
  return { files, index, filtered, urlDuplicates };
}

export const toCsv = (header: readonly string[], rows: string[][]): string =>
  stringify([[...header], ...rows], { record_delimiter: "\n" });
