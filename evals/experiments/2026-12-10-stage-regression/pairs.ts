import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pair } from "./model.ts";
import { exportDataDir } from "./paths.ts";

export type { Pair };

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asRec = (v: unknown): Rec => (isRec(v) ? v : {});
const asStr = (v: unknown): string => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
const strList = (v: unknown): string[] => asArray(v).map((x) => asStr(x)).filter(Boolean);
const oneLine = (v: unknown): string => asStr(v).replaceAll(/\s+/g, " ").trim();

export const PAIR_CHAR_BUDGET = 25000;
export const SUMMARY_CHARS = 600;
export const FULLTEXT_CHARS = 1500;
export const NOT_PICKED_LIMIT = 40;
export const PSQL_BIN = "/Users/sean/Developer/news-digest/bin/psql";
export const PSQL_CWD = "/Users/sean/Developer/news-digest";

export interface RunArticle {
  title: string;
  summary: string;
}

export interface ClusterInfo {
  story: string;
  article_ids: string[];
}

export interface RunContext {
  clusters: ClusterInfo[];
  articles: Map<string, RunArticle>;
  fulltext: Map<string, string>;
}

const ENTITY_CHAR: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'" };
const DANGLING_ENTITY = /&[#a-zA-Z0-9]{0,8}$/;

function legacyText(s: string): string {
  const unescaped = DANGLING_ENTITY.test(s) ? s.replace(DANGLING_ENTITY, "").trimEnd() : s;
  return unescaped.replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENTITY_CHAR[e] ?? e);
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      i++;
    } else if (ch === ",") {
      pushField();
      i++;
    } else if (ch === "\n") {
      pushRow();
      i++;
    } else if (ch === "\r") {
      i++;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== "" || row.length) pushRow();
  return rows.filter((r) => r.some((c) => c !== ""));
}

export function parseArticlesCsv(text: string): Map<string, RunArticle> {
  const out = new Map<string, RunArticle>();
  const rows = parseCsvRows(text);
  const header = rows[0] ?? [];
  const col = (name: string) => header.indexOf(name);
  const idIdx = col("article_id");
  const titleIdx = col("title");
  const summaryIdx = col("summary");
  if (idIdx < 0) return out;
  for (const r of rows.slice(1)) {
    const id = (r[idIdx] ?? "").trim();
    if (!id) continue;
    let summary = summaryIdx >= 0 ? (r[summaryIdx] ?? "") : "";
    if (summary.endsWith(" [truncated]")) summary = summary.slice(0, -" [truncated]".length);
    out.set(id, {
      title: legacyText(titleIdx >= 0 ? (r[titleIdx] ?? "") : ""),
      summary: legacyText(summary),
    });
  }
  return out;
}

function parseMaybeJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

export function parseCorpusArticles(raw: unknown): Map<string, RunArticle> {
  const out = new Map<string, RunArticle>();
  for (const a of asArray(parseMaybeJson(raw))) {
    const rec = asRec(a);
    const id = asStr(rec["id"]);
    if (!id) continue;
    const ninjs = asRec(rec["ninjs"]);
    const headlines = asArray(ninjs["headlines"]).filter(isRec);
    const headline = headlines.find((h) => h["role"] === "main") ?? headlines[0];
    const descriptions = asArray(ninjs["descriptions"]).filter(isRec);
    const description = descriptions.find((d) => d["role"] === "summary") ?? descriptions[0];
    out.set(id, { title: asStr(headline?.["value"]), summary: description ? asStr(description["value"]) : "" });
  }
  return out;
}

export function parseFulltext(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const parsed = parseMaybeJson(raw);
  if (!isRec(parsed)) return out;
  for (const [id, v] of Object.entries(parsed)) {
    if (typeof v === "string") out.set(id, v);
    else if (isRec(v) && typeof v["text"] === "string") out.set(id, v["text"]);
  }
  return out;
}

export function parseClusters(raw: unknown): ClusterInfo[] {
  const parsed = parseMaybeJson(raw);
  const list = Array.isArray(parsed) ? parsed : isRec(parsed) ? asArray(parsed["clusters"]) : [];
  return list.filter(isRec).map((c) => ({
    story: asStr(c["story"] ?? c["name"] ?? c["primary_event"] ?? c["label"]),
    article_ids: strList(c["article_ids"]),
  }));
}

export function parseRunArtifacts(rows: { name: string; content: string }[]): RunContext {
  const byName = new Map(rows.map((r) => [r.name, r.content]));
  const clusters = byName.has("clusters.json") ? parseClusters(byName.get("clusters.json")) : [];
  let articles: Map<string, RunArticle>;
  if (byName.has("corpus.json")) {
    articles = parseCorpusArticles(byName.get("corpus.json"));
  } else {
    articles = new Map();
    const csvs = [...byName.entries()]
      .filter(([name]) => /^articles_\d+\.csv$/.test(name))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    for (const [, content] of csvs) {
      for (const [id, art] of parseArticlesCsv(content)) articles.set(id, art);
    }
  }
  const fulltext = byName.has("article_fulltext.json") ? parseFulltext(byName.get("article_fulltext.json")) : new Map();
  return { clusters, articles, fulltext };
}

export function sqlForRun(run: number): string {
  if (!Number.isInteger(run)) throw new Error(`run id must be an integer, got ${run}`);
  return `SELECT COALESCE(json_agg(json_build_object('name', name, 'content', content) ORDER BY name), '[]'::json) FROM artifacts WHERE run_id=${run} AND status='current' AND (name IN ('clusters.json', 'corpus.json', 'article_fulltext.json') OR name ~ '^articles_[0-9]+[.]csv$');\n`;
}

export function fetchRunContext(run: number): RunContext {
  const r = spawnSync(PSQL_BIN, ["-At"], {
    cwd: PSQL_CWD,
    input: sqlForRun(run),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`bin/psql spawn failed: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`bin/psql exited ${r.status}: ${(r.stderr ?? "").slice(0, 500)}`);
  const rows = JSON.parse((r.stdout ?? "").trim() || "[]") as { name: string; content: string }[];
  return parseRunArtifacts(rows);
}

export function createRunContextCache(
  fetch: (run: number) => RunContext | undefined,
): (run: number) => RunContext | undefined {
  const cache = new Map<number, RunContext | undefined>();
  return (run: number) => {
    if (!cache.has(run)) {
      try {
        cache.set(run, fetch(run));
      } catch (e) {
        console.error(`warning: run ${run} context unavailable: ${e instanceof Error ? e.message : String(e)}`);
        cache.set(run, undefined);
      }
    }
    return cache.get(run);
  };
}

const CITED_KEYS = new Set(["article_ids", "ids", "supported_by", "sources", "article_id", "cited_ids", "failed_angles"]);

export function collectCitedIds(outputs: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const walk = (v: unknown, key: string): void => {
    if (typeof v === "string") {
      if (CITED_KEYS.has(key) && /^A\d+$/.test(v) && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x, key);
      return;
    }
    if (isRec(v)) for (const [k, val] of Object.entries(v)) walk(val, k);
  };
  for (const o of outputs) walk(o, "");
  return out;
}

function truncateChars(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function formatArticle(id: string, ctx: RunContext, withFulltext: boolean): string {
  const art = ctx.articles.get(id);
  const title = art ? truncateChars(oneLine(art.title), SUMMARY_CHARS) || "(no title)" : "(not in run corpus)";
  const lines = [`${id} — ${title}`];
  if (art?.summary) lines.push(`Summary: ${truncateChars(oneLine(art.summary), SUMMARY_CHARS)}`);
  if (withFulltext) {
    const ft = ctx.fulltext.get(id);
    if (ft) lines.push(`Full text: ${truncateChars(oneLine(ft), FULLTEXT_CHARS)}`);
  }
  return lines.join("\n");
}

export function renderSourcesSection(ids: string[], ctx: RunContext, budget: number): string {
  const header = "Sources\n";
  if (budget <= header.length + 24) return truncate("Sources\n\n[omitted: over pair character budget]", Math.max(budget, 0));
  const noteFor = (shown: number) => `... [source list truncated: showing ${shown} of ${ids.length} cited articles]`;
  const lines: string[] = [];
  let used = header.length + 1;
  let shown = 0;
  let cutFulltext = false;
  for (const id of ids) {
    const full = formatArticle(id, ctx, true);
    const short = formatArticle(id, ctx, false);
    const reserve = shown + 1 < ids.length || full.length > short.length ? 64 : 0;
    if (used + full.length + 1 + reserve <= budget) {
      lines.push(full);
      used += full.length + 1;
      shown++;
    } else if (short !== full && used + short.length + 1 + 64 <= budget) {
      lines.push(short);
      used += short.length + 1;
      shown++;
      cutFulltext = true;
      break;
    } else {
      break;
    }
  }
  const truncated = shown < ids.length || cutFulltext;
  const body = lines.join("\n");
  const note = truncated ? `\n${noteFor(shown)}` : "";
  return truncate(`${header}\n${body}${note}`, budget);
}

function pickedIndices(output: unknown): Set<number> {
  const out = new Set<number>();
  const rec = asRec(output);
  for (const tier of ["must_know", "should_know"]) {
    for (const p of asArray(rec[tier])) {
      const idx = asRec(p)["cluster_index"];
      if (typeof idx === "number" && Number.isInteger(idx)) out.add(idx);
    }
  }
  return out;
}

function notPickedSection(clusters: ClusterInfo[], picked: Set<number>): string {
  const remaining = clusters
    .map((c, i) => ({ ...c, index: i }))
    .filter((c) => !picked.has(c.index))
    .sort((a, b) => b.article_ids.length - a.article_ids.length || a.index - b.index)
    .slice(0, NOT_PICKED_LIMIT);
  if (!remaining.length) return "";
  const lines = remaining.map(
    (c) => `- cluster ${c.index} "${c.story}" — ${c.article_ids.length} article${c.article_ids.length === 1 ? "" : "s"}`,
  );
  return `Largest clusters not picked by either output (label — size):\n${lines.join("\n")}`;
}

function truncate(s: string, max = 20000): string {
  const marker = "\n... [truncated]";
  if (s.length <= max) return s;
  if (max <= marker.length) return s.slice(0, Math.max(max, 0));
  return s.slice(0, max - marker.length) + marker;
}

function pretty(v: unknown): string {
  return truncate(JSON.stringify(v, null, 1), 20000);
}

export function renderContext(context: unknown): string {
  if (context === undefined || context === null) return "";
  if (typeof context === "string") return context.trim();
  if (typeof context === "number" || typeof context === "boolean") return String(context);
  if (Array.isArray(context)) return pretty(context);
  if (isRec(context)) {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(context)) {
      if (value === undefined) continue;
      const rendered = typeof value === "string" ? value : pretty(value);
      if (rendered.trim()) parts.push(`${key}:\n${rendered}`);
    }
    return truncate(parts.join("\n\n"));
  }
  return truncate(String(context));
}

const normalizeMode = (mode: unknown, fallback = "unknown"): string => {
  const m = asStr(mode).trim().toLowerCase();
  if (!m) return fallback;
  if (m === "thread") return "threads";
  return m;
};

export function newIsForId(id: string): "A" | "B" {
  const digest = createHash("sha256").update(id).digest();
  return (digest[0] ?? 0) % 2 === 0 ? "A" : "B";
}

interface ClusterMaps {
  byIndex: Map<number, { story: string; size: number }>;
  byArticle: Map<string, string>;
}

function clusterMaps(raw: unknown): ClusterMaps {
  const byIndex = new Map<number, { story: string; size: number }>();
  const byArticle = new Map<string, string>();
  const clusters = Array.isArray(raw) ? raw : isRec(raw) && Array.isArray(raw["clusters"]) ? raw["clusters"] : null;
  if (clusters) {
    clusters.forEach((c, i) => {
      const rec = asRec(c);
      const story = asStr(rec["story"] ?? rec["name"] ?? rec["primary_event"] ?? rec["label"]);
      const idxRaw = rec["cluster_index"] ?? rec["index"];
      const idx = typeof idxRaw === "number" ? idxRaw : i;
      const size = strList(rec["article_ids"]).length || (typeof rec["size"] === "number" ? rec["size"] : 0);
      if (story) byIndex.set(idx, { story, size });
      for (const a of strList(rec["article_ids"])) {
        byArticle.set(a, story);
        if (story && !byIndex.has(idx)) byIndex.set(idx, { story, size });
      }
    });
    return { byIndex, byArticle };
  }
  if (isRec(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const n = Number(k.replace(/^C/, ""));
      const story = typeof v === "string" ? v : asStr(asRec(v)["story"]);
      const size = isRec(v) ? strList(v["article_ids"]).length : 0;
      if (Number.isInteger(n) && story) byIndex.set(n, { story, size });
    }
  }
  return { byIndex, byArticle };
}

function findClusterMaps(candidates: unknown[]): ClusterMaps {
  for (const c of candidates) {
    if (c === undefined || c === null) continue;
    const maps = clusterMaps(c);
    if (maps.byIndex.size || maps.byArticle.size) return maps;
  }
  return { byIndex: new Map(), byArticle: new Map() };
}

function renderPicks(tier: string, picks: unknown, byIndex: Map<number, { story: string; size: number }>, byArticle: Map<string, string>): string[] {
  const list = asArray(picks);
  const lines = [`${tier} (${list.length}):`];
  for (const entry of list) {
    const rec = asRec(entry);
    const ids = strList(rec["article_ids"] ?? rec["articleIds"] ?? rec["sources"]);
    const idxRaw = rec["cluster_index"] ?? rec["clusterIndex"] ?? rec["cluster_id"];
    const idx = typeof idxRaw === "number" ? idxRaw : typeof idxRaw === "string" ? Number(idxRaw.replace(/^C/, "")) : undefined;
    const info = idx !== undefined && Number.isInteger(idx) ? byIndex.get(idx) : undefined;
    let story = info?.story;
    if (!story && ids.length) {
      const counts = new Map<string, number>();
      for (const a of ids) {
        const s = byArticle.get(a);
        if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
      }
      story = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    }
    const label = idx !== undefined && Number.isInteger(idx) ? `cluster ${idx}` : "pick";
    const storyText = story ? ` "${story}"` : "";
    const countText = info && info.size ? ` (${info.size} article${info.size === 1 ? "" : "s"})` : "";
    const idList = ids.length ? ids.join(", ") : "(no article ids)";
    const extra = rec["story"] && !story ? ` "${asStr(rec["story"])}"` : "";
    lines.push(`- ${label}${storyText || extra}${countText}: ${idList}`);
  }
  return lines;
}

function renderSelect(output: unknown): string {
  const rec = asRec(output);
  const lines: string[] = [];
  lines.push(...renderPicks("must_know", rec["must_know"], EMPTY_CLUSTERS.byIndex, EMPTY_CLUSTERS.byArticle));
  lines.push(...renderPicks("should_know", rec["should_know"], EMPTY_CLUSTERS.byIndex, EMPTY_CLUSTERS.byArticle));
  const blurb = asStr(rec["not_covered_blurb"]);
  if (blurb) lines.push(`not_covered_blurb: ${oneLine(blurb)}`);
  return lines.join("\n");
}

const EMPTY_CLUSTERS: ClusterMaps = { byIndex: new Map(), byArticle: new Map() };

function renderSelectWithMaps(output: unknown, maps: ClusterMaps): string {
  const rec = asRec(output);
  const lines: string[] = [];
  lines.push(...renderPicks("must_know", rec["must_know"], maps.byIndex, maps.byArticle));
  lines.push(...renderPicks("should_know", rec["should_know"], maps.byIndex, maps.byArticle));
  const blurb = asStr(rec["not_covered_blurb"]);
  if (blurb) lines.push(`not_covered_blurb: ${oneLine(blurb)}`);
  return lines.join("\n");
}

interface AttrInputStory {
  key: string;
  headline: string;
  ids: string[];
  claims: { field: string; text: string; supported_by: string[] }[];
}

function parseAttrInput(raw: unknown): AttrInputStory[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  return asArray(parsed)
    .filter(isRec)
    .map((s) => ({
      key: asStr(s["key"]),
      headline: asStr(s["headline"]),
      ids: strList(s["ids"]),
      claims: asArray(s["claims"]).filter(isRec).map((c) => ({
        field: asStr(c["field"]),
        text: asStr(c["text"]),
        supported_by: strList(c["supported_by"]),
      })),
    }));
}

function renderAttribute(output: unknown): string {
  const rec = asRec(output);
  const input = parseAttrInput(rec["input"]);
  const storiesRaw = rec["stories"];
  const lines: string[] = [];
  const renderClaims = (claims: unknown) => {
    for (const c of asArray(claims)) {
      const claim = asRec(c);
      const by = strList(claim["supported_by"]);
      const differs = asArray(claim["differs"])
        .map((d) => {
          if (typeof d === "string") return d;
          const rec = asRec(d);
          const aid = asStr(rec["article_id"]);
          const quote = asStr(rec["quote"]);
          return quote ? `${aid} ("${quote}")` : aid || asStr(rec["text"]);
        })
        .filter(Boolean);
      const field = asStr(claim["field"]) || "?";
      const text = asStr(claim["text"]);
      let line = `- [${field}] ${text} — supported_by: ${by.length ? by.join(", ") : "(none)"}`;
      if (differs.length) line += `; differs: ${differs.join(", ")}`;
      lines.push(line);
    }
  };
  if (isRec(storiesRaw)) {
    for (const [storyKey, value] of Object.entries(storiesRaw)) {
      const story = asRec(value);
      const matched =
        input.find((s) => s.key === storyKey) ??
        input.find((s) => storyKey.toLowerCase().includes(s.headline.toLowerCase()) && s.headline) ??
        input.find((s) => s.headline && storyKey.toLowerCase().includes(s.headline.toLowerCase()));
      const heading =
        matched && matched.key && matched.key.length <= 8 ? `${matched.key} — ${matched.headline}` : matched ? matched.headline : storyKey;
      const complete = story["complete"] === false ? " (incomplete)" : "";
      lines.push(`${heading}${complete}`);
      renderClaims(story["claims"]);
      for (const u of asArray(story["unverified"])) {
        const urec = asRec(u);
        lines.push(`- unverified: [${asStr(urec["field"])}] ${asStr(urec["text"])}`);
      }
      for (const u of asArray(story["stale"])) {
        const urec = asRec(u);
        lines.push(`- stale: [${asStr(urec["field"])}] ${asStr(urec["text"])}${urec["article_id"] ? ` (${asStr(urec["article_id"])})` : ""}`);
      }
    }
    return lines.join("\n");
  }
  if (Array.isArray(storiesRaw)) {
    for (const value of storiesRaw) {
      const story = asRec(value);
      const key = asStr(story["key"] ?? story["story_id"] ?? story["headline"]);
      if (key) lines.push(key);
      renderClaims(story["claims"]);
    }
    return lines.join("\n");
  }
  if (input.length) {
    for (const s of input) {
      lines.push(`${s.key} — ${s.headline}`);
      for (const c of s.claims) lines.push(`- [${c.field}] ${c.text} — supported_by: ${c.supported_by.join(", ") || "(none)"}`);
    }
    return lines.join("\n");
  }
  return genericRender(output);
}

function renderCoherence(output: unknown): string {
  const rec = asRec(output);
  const results = asArray(rec["results"] ?? output);
  const lines: string[] = [];
  for (const r of results) {
    const res = asRec(r);
    const sid = asStr(res["story_id"] ?? res["storyId"] ?? "?");
    const pass = res["pass"] === true;
    const headline = asStr(res["headline"]);
    lines.push(`${sid} ${pass ? "PASS" : "FAIL"}${headline ? ` — ${headline}` : ""}`);
    const failed = strList(res["failed_fields"]);
    if (failed.length) lines.push(`  failed_fields: ${failed.join(", ")}`);
    const kinds = res["failure_kinds"];
    if (isRec(kinds) && Object.keys(kinds).length) {
      lines.push(`  failure_kinds: ${Object.entries(kinds).map(([k, v]) => `${k}=${asStr(v)}`).join(", ")}`);
    }
    const failedAngles = strList(res["failed_angles"]);
    if (failedAngles.length) lines.push(`  failed_angles: ${failedAngles.join(", ")}`);
    const reason = asStr(res["reason"]);
    if (reason) lines.push(`  reason: ${oneLine(reason)}`);
    const claims = asArray(res["claims"]);
    for (const c of claims) {
      const claim = asRec(c);
      const by = strList(claim["supported_by"]);
      const label = by.length ? "kept" : "dropped";
      lines.push(`  ${label}: [${asStr(claim["field"]) || "?"}] ${asStr(claim["text"])} — supported_by: ${by.join(", ") || "(none)"}`);
    }
    if (!claims.length && reason) lines.push(`  reason: ${oneLine(reason)}`);
  }
  return lines.join("\n") || genericRender(output);
}

function renderCluster(output: unknown, fallback?: ClusterInfo[]): string {
  const rec = asRec(output);
  const clusters = asArray(rec["clusters"] ?? output);
  if (!clusters.length || !isRec(clusters[0])) return genericRender(output);
  const lines: string[] = [];
  clusters.forEach((c, i) => {
    const cluster = asRec(c);
    const story =
      asStr(cluster["story"] ?? cluster["name"] ?? cluster["primary_event"]) || fallback?.[i]?.story || `cluster ${i + 1}`;
    const ids = strList(cluster["article_ids"]);
    const size = ids.length || fallback?.[i]?.article_ids.length || (typeof cluster["size"] === "number" ? cluster["size"] : 0);
    lines.push(`cluster ${i}: ${story} — ${size} article${size === 1 ? "" : "s"}${ids.length ? `: ${ids.join(", ")}` : ""}`);
  });
  return lines.join("\n");
}

function parseRepairInput(raw: unknown): Map<string, Rec> {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return new Map();
    }
  }
  const map = new Map<string, Rec>();
  for (const r of asArray(parsed)) {
    if (isRec(r)) map.set(asStr(r["story_id"]), r);
  }
  return map;
}

function renderRepair(output: unknown): string {
  const rec = asRec(output);
  const results = asArray(rec["results"] ?? output);
  const before = parseRepairInput(rec["input"]);
  const lines: string[] = [];
  for (const r of results) {
    const res = asRec(r);
    const sid = asStr(res["story_id"] ?? "?");
    const status = asStr(res["action"] ?? res["status"]);
    const headingParts = [sid];
    if (status) headingParts.push(status);
    if (res["recheck_pass"] !== undefined) headingParts.push(`recheck_pass: ${String(res["recheck_pass"])}`);
    lines.push(headingParts.join(" "));
    const patch: Rec = isRec(res["patched_fields"]) ? res["patched_fields"] : res;
    const req = before.get(sid);
    const reqFields = isRec(req?.["fields"]) ? req["fields"] : {};
    const flagged = strList(req?.["failed_fields"]);
    const fields = ["headline", "summary", "why_it_matters"].filter(
      (f) => asStr(patch[f]) || (reqFields[f] && flagged.includes(f)),
    );
    for (const f of fields) {
      const beforeText = asStr(reqFields[f]);
      const afterText = asStr(patch[f]);
      if (beforeText && afterText && beforeText !== afterText) {
        lines.push(`  ${f} before: ${oneLine(beforeText)}`);
        lines.push(`  ${f} after: ${oneLine(afterText)}`);
      } else if (afterText) {
        lines.push(`  ${f} after: ${oneLine(afterText)}`);
      } else if (beforeText) {
        lines.push(`  ${f} before: ${oneLine(beforeText)}`);
      }
    }
    const reason = asStr(req?.["reason"]);
    if (reason) lines.push(`  flagged: ${oneLine(reason)}`);
    const guard = asStr(res["guard"]);
    if (guard) lines.push(`  guard: ${oneLine(guard)}`);
  }
  const dropped = asArray(rec["dropped_angles"]);
  for (const d of dropped) {
    const drec = asRec(d);
    lines.push(`dropped_angles ${asStr(drec["story_id"])}: ${strList(drec["article_ids"]).join(", ")}`);
  }
  return lines.join("\n") || genericRender(output);
}

interface StorySlice {
  matchKey: string;
  byHeadline: boolean;
  storyKey: string;
  order: number;
  present: boolean;
  text: string;
  citedRaw: unknown[];
  exactKey?: boolean;
}

const normalizeHeadline = (s: string): string => s.trim().toLowerCase().replaceAll(/\s+/g, " ");

function attributeSlices(output: unknown): StorySlice[] {
  const rec = asRec(output);
  const inputStories = parseAttrInput(rec["input"]);
  const rawInput = asArray(parseMaybeJson(rec["input"])).filter(isRec);
  const storiesRaw = rec["stories"];
  const slices: StorySlice[] = [];
  if (isRec(storiesRaw)) {
    const entries = Object.entries(storiesRaw);
    const used = new Set<number>();
    inputStories.forEach((inp, idx) => {
      const entryIdx = entries.findIndex(
        ([k], ei) => !used.has(ei) && (k === inp.key || (!!inp.headline && k.toLowerCase().includes(inp.headline.toLowerCase()))),
      );
      const entry = entryIdx >= 0 ? entries[entryIdx] : undefined;
      if (entry) used.add(entryIdx);
      const present = !!entry;
      const rawInp = rawInput[idx] ?? inp;
      slices.push({
        matchKey: normalizeHeadline(inp.headline) || inp.key,
        byHeadline: !!normalizeHeadline(inp.headline),
        storyKey: inp.key,
        order: idx,
        present,
        text: present
          ? renderAttribute({ input: JSON.stringify([rawInp]), stories: { [entry![0]]: entry![1] } })
          : "(story absent)",
        citedRaw: [rawInp, entry?.[1]].filter((v) => v !== undefined),
      });
    });
    entries.forEach(([k, v], ei) => {
      if (used.has(ei)) return;
      slices.push({
        matchKey: k,
        byHeadline: false,
        storyKey: k,
        order: slices.length,
        present: true,
        text: renderAttribute({ stories: { [k]: v } }),
        citedRaw: [v],
      });
    });
    return slices;
  }
  if (Array.isArray(storiesRaw)) {
    return storiesRaw.filter(isRec).map((story, i) => {
      const key = asStr(story["key"] ?? story["story_id"] ?? story["headline"]);
      return {
        matchKey: normalizeHeadline(asStr(story["headline"])) || key || `story-${i}`,
        byHeadline: !!normalizeHeadline(asStr(story["headline"])),
        storyKey: key,
        order: i,
        present: true,
        text: renderAttribute({ stories: [story] }),
        citedRaw: [story],
      };
    });
  }
  return inputStories.map((inp, idx) => ({
    matchKey: normalizeHeadline(inp.headline) || inp.key,
    byHeadline: !!normalizeHeadline(inp.headline),
    storyKey: inp.key,
    order: idx,
    present: false,
    text: "(story absent)",
    citedRaw: [rawInput[idx] ?? inp],
  }));
}

function coherenceSlices(output: unknown): StorySlice[] {
  const rec = asRec(output);
  return asArray(rec["results"] ?? output)
    .filter(isRec)
    .map((r, i) => {
      const sid = asStr(r["story_id"]);
      const headline = asStr(r["headline"]);
      return {
        matchKey: sid || normalizeHeadline(headline) || `result-${i}`,
        byHeadline: !sid,
        storyKey: sid,
        order: i,
        present: true,
        text: renderCoherence({ results: [r] }),
        citedRaw: [r],
      };
    });
}

function repairSlices(output: unknown): StorySlice[] {
  const rec = asRec(output);
  const before = parseRepairInput(rec["input"]);
  return asArray(rec["results"] ?? output)
    .filter(isRec)
    .map((r, i) => {
      const sid = asStr(r["story_id"]);
      return {
        matchKey: sid || `result-${i}`,
        byHeadline: false,
        storyKey: sid,
        order: i,
        present: true,
        text: renderRepair({ input: rec["input"], results: [r] }),
        citedRaw: [r, before.get(sid)].filter((v) => v !== undefined),
      };
    });
}

function contextEntryFor(context: unknown, key: string): Rec | undefined {
  if (!isRec(context) || !key) return undefined;
  const v = context[key];
  if (Array.isArray(v)) return { article_ids: strList(v) };
  if (isRec(v)) return v;
  if (typeof v === "string" && /^A\d+$/.test(v)) return { article_ids: [v] };
  return undefined;
}

function isIdMappingFor(context: unknown, key: string): boolean {
  const entry = contextEntryFor(context, key);
  return !!entry && ("article_ids" in entry || "cited_ids" in entry || "sources" in entry || "ids" in entry || "articleIds" in entry || "storyIds" in entry);
}

function writeSlices(output: unknown, context?: unknown): StorySlice[] {
  return writeEntriesOf(output).map((e, i) => {
    const headline = asStr(e.story["headline"]);
    const sid = e.storyId;
    const text = renderWriteStoryBlock(e.story, sid, e.legacy);
    const citedRaw: unknown[] = [];
    const ctxEntry = contextEntryFor(context, sid);
    if (ctxEntry) citedRaw.push(ctxEntry);
    const planIds = [...strList(e.plan["storyIds"]), ...strList(e.plan["story_ids"]), ...strList(e.plan["article_ids"])];
    if (planIds.length) citedRaw.push({ article_ids: planIds });
    citedRaw.push(e.story);
    return {
      matchKey: sid || normalizeHeadline(headline) || `story-${i}`,
      byHeadline: !sid && !!normalizeHeadline(headline),
      storyKey: sid,
      order: i,
      present: !!text,
      text: text || "(story absent)",
      citedRaw,
      exactKey: !!sid,
    };
  });
}

function threadsSlices(output: unknown, context?: unknown): StorySlice[] {
  return threadInstallmentsOf(output).map((e, i) => {
    const lines = renderInstallment(e.inst, e.threadId ? `thread ${e.threadId}:` : undefined);
    const citedRaw: unknown[] = [e.inst];
    const ctxEntry = contextEntryFor(context, e.threadId);
    if (ctxEntry) citedRaw.push(ctxEntry);
    return {
      matchKey: e.threadId || `thread-${i}`,
      byHeadline: false,
      storyKey: e.threadId,
      order: i,
      present: lines.length > 0,
      text: lines.join("\n") || "(thread absent)",
      citedRaw,
      exactKey: !!e.threadId,
    };
  });
}

function storySlicesFor(mode: string, output: unknown, context?: unknown): StorySlice[] {
  if (mode === "attribute") return attributeSlices(output);
  if (mode === "coherence") return coherenceSlices(output);
  if (mode === "repair") return repairSlices(output);
  if (mode === "write") return writeSlices(output, context);
  if (mode === "threads") return threadsSlices(output, context);
  return [];
}

interface StoryUnion {
  storyKey: string;
  order: number;
  newSlice?: StorySlice;
  prodSlice?: StorySlice;
}

function unionStorySlices(newSlices: StorySlice[], prodSlices: StorySlice[]): StoryUnion[] {
  const out: StoryUnion[] = [];
  const byMatch = new Map<string, StoryUnion>();
  for (const s of newSlices) {
    const u: StoryUnion = { storyKey: "", order: s.order, newSlice: s };
    out.push(u);
    if (!byMatch.has(s.matchKey)) byMatch.set(s.matchKey, u);
  }
  for (const s of prodSlices) {
    let u = byMatch.get(s.matchKey);
    if (!u && !s.byHeadline && !s.exactKey && !/^S\d+$/.test(s.storyKey) && !/^S\d+$/.test(s.matchKey))
      u = out.find(
        (x) =>
          !x.prodSlice &&
          x.newSlice?.order === s.order &&
          !x.newSlice.byHeadline &&
          !x.newSlice.exactKey &&
          !/^S\d+$/.test(x.newSlice.storyKey) &&
          !/^S\d+$/.test(x.newSlice.matchKey),
      );
    if (u && !u.prodSlice) u.prodSlice = s;
    else out.push({ storyKey: "", order: s.order, prodSlice: s });
  }
  out.sort((a, b) => a.order - b.order);
  out.forEach((u, i) => {
    const candidates = [u.newSlice, u.prodSlice];
    u.storyKey =
      candidates.find((s) => s && /^S\d+$/.test(s.storyKey))?.storyKey ??
      candidates.find((s) => s?.storyKey && s.storyKey.length <= 24 && !s.storyKey.includes("|"))?.storyKey ??
      `S${i + 1}`;
  });
  return out;
}

function renderSources(sources: unknown): string {
  return asArray(sources)
    .map((s) => (typeof s === "string" ? s : asStr(asRec(s)["article_id"])))
    .filter(Boolean)
    .join(", ");
}

function genericProseLines(key: string, value: unknown, indent: string): string[] {
  if (typeof value === "string") {
    const text = oneLine(value);
    return text ? [`${indent}${key}: ${text}`] : [];
  }
  if (Array.isArray(value)) {
    const lines: string[] = [];
    for (const item of value) {
      if (typeof item === "string") {
        const text = oneLine(item);
        if (text) lines.push(`${indent}${key}: ${text}`);
      } else if (isRec(item)) {
        const proseKey = ["angle", "text", "fact", "summary", "headline", "detail", "description", "content"].find(
          (k) => typeof item[k] === "string" && asStr(item[k]).trim(),
        );
        if (!proseKey) continue;
        const aid = asStr(item["article_id"]);
        const source = asStr(item["source"]);
        const bias = asStr(item["bias"]);
        lines.push(
          `${indent}${key}${aid ? ` [${aid}]` : ""}${source ? ` ${source}` : ""}: ${oneLine(item[proseKey])}${bias ? ` (bias: ${bias})` : ""}`,
        );
      }
    }
    return lines;
  }
  if (isRec(value)) {
    const parts = Object.entries(value)
      .filter(([k, v]) => typeof v === "string" && v.trim() && !/(^id$|_id$)/.test(k))
      .map(([, v]) => oneLine(v));
    return parts.length ? [`${indent}${key}: ${parts.join("; ")}`] : [];
  }
  return [];
}

interface WriteEntry {
  storyId: string;
  story: Rec;
  plan: Rec;
  entry: Rec;
  legacy: boolean;
}

function writeEntryOf(entry: Rec, legacy: boolean): WriteEntry {
  const draft = asRec(entry["draft"]);
  const story = isRec(draft["story"]) ? draft["story"] : isRec(entry["story"]) ? entry["story"] : entry;
  const plan = isRec(draft["plan"]) ? draft["plan"] : isRec(entry["plan"]) ? entry["plan"] : {};
  return { storyId: asStr(entry["story_id"] ?? story["story_id"]), story, plan, entry, legacy };
}

function writeEntriesOf(output: unknown): WriteEntry[] {
  if (Array.isArray(output)) return output.filter(isRec).map((entry) => writeEntryOf(entry, false));
  const rec = asRec(output);
  if (Array.isArray(rec["stories"])) return rec["stories"].filter(isRec).map((entry) => writeEntryOf(entry, false));
  const out: WriteEntry[] = [];
  for (const tier of ["must_know", "should_know"]) {
    for (const entry of asArray(rec[tier]).filter(isRec)) out.push(writeEntryOf(entry, true));
  }
  return out;
}

function renderWriteStoryBlock(story: Rec, storyId: string, includeSources: boolean): string {
  const lines: string[] = [];
  if (storyId) lines.push(`- ${storyId}`);
  const pushField = (label: string, value: unknown) => {
    if (asStr(value)) lines.push(`  ${label}: ${oneLine(value)}`);
  };
  pushField("headline", story["headline"]);
  pushField("summary", story["summary"]);
  pushField("why_it_matters", story["why_it_matters"]);
  if (includeSources) {
    const sources = renderSources(story["sources"]);
    if (sources) lines.push(`  sources: ${sources}`);
  }
  for (const rv of asArray(story["reporting_varies"])) {
    if (typeof rv === "string") {
      const text = oneLine(rv);
      if (text) lines.push(`  reporting_varies: ${text}`);
      continue;
    }
    const angle = asRec(rv);
    const angleText = oneLine(angle["angle"] ?? angle["text"] ?? angle["fact"]);
    if (!angleText) continue;
    const aid = asStr(angle["article_id"]);
    const source = asStr(angle["source"]);
    lines.push(
      `  reporting_varies${aid ? ` [${aid}]` : ""}${source ? ` ${source}` : ""}: ${angleText}${angle["bias"] ? ` (bias: ${asStr(angle["bias"])})` : ""}`,
    );
  }
  const handled = new Set(["story_id", "headline", "summary", "why_it_matters", "reporting_varies", "sources"]);
  for (const [key, value] of Object.entries(story)) {
    if (handled.has(key)) continue;
    lines.push(...genericProseLines(key, value, "  "));
  }
  return lines.join("\n");
}

function renderWrite(output: unknown): string {
  const rec = asRec(output);
  if (Array.isArray(output) || Array.isArray(rec["stories"])) {
    const blocks = writeEntriesOf(output)
      .map((e) => renderWriteStoryBlock(e.story, e.storyId, false))
      .filter(Boolean);
    if (blocks.length) return blocks.join("\n");
    return genericRender(output);
  }
  const root = isRec(output) && (rec["must_know"] !== undefined || rec["should_know"] !== undefined) ? rec : null;
  if (!root) return genericRender(output);
  const lines: string[] = [];
  for (const tier of ["must_know", "should_know"]) {
    const stories = asArray(root[tier]);
    if (!stories.length) continue;
    lines.push(`${tier}:`);
    for (const s of stories) {
      const story = asRec(s);
      const sid = asStr(story["story_id"]);
      if (sid) lines.push(`- ${sid}`);
      if (asStr(story["headline"])) lines.push(`  headline: ${oneLine(story["headline"])}`);
      if (asStr(story["summary"])) lines.push(`  summary: ${oneLine(story["summary"])}`);
      if (asStr(story["why_it_matters"])) lines.push(`  why_it_matters: ${oneLine(story["why_it_matters"])}`);
      const sources = renderSources(story["sources"]);
      if (sources) lines.push(`  sources: ${sources}`);
      for (const rv of asArray(story["reporting_varies"])) {
        const angle = asRec(rv);
        lines.push(
          `  reporting_varies [${asStr(angle["article_id"])}] ${asStr(angle["source"])}: ${oneLine(angle["angle"])}${angle["bias"] ? ` (bias: ${asStr(angle["bias"])})` : ""}`,
        );
      }
    }
  }
  if (asStr(root["preheader"])) lines.push(`preheader: ${oneLine(root["preheader"])}`);
  return lines.join("\n") || genericRender(output);
}

function idListOf(v: unknown): string[] {
  if (typeof v === "string") return v.trim() ? [v.trim()] : [];
  return strList(v);
}

function proseStringList(v: unknown): string[] {
  const out: string[] = [];
  for (const item of asArray(v)) {
    if (typeof item === "string") {
      if (item.trim()) out.push(item);
    } else if (isRec(item)) {
      const text = asStr(item["question"] ?? item["text"] ?? item["fact"] ?? item["headline"]);
      if (text.trim()) out.push(text);
    }
  }
  return out;
}

interface ThreadInstallmentEntry {
  threadId: string;
  inst: Rec;
}

function threadInstallmentsOf(output: unknown): ThreadInstallmentEntry[] {
  const toEntry = (inst: Rec, fallbackId = ""): ThreadInstallmentEntry => ({
    threadId: asStr(inst["thread_id"] ?? inst["threadId"] ?? fallbackId),
    inst,
  });
  if (Array.isArray(output)) return output.filter(isRec).map((inst) => toEntry(inst));
  const rec = asRec(output);
  const raw = rec["installments"] ?? rec["thread_installments"];
  if (Array.isArray(raw)) return raw.filter(isRec).map((inst) => toEntry(inst));
  if (isRec(raw)) return Object.entries(raw).filter(([, v]) => isRec(v)).map(([tid, v]) => toEntry(v as Rec, tid));
  if (
    rec["whats_new"] !== undefined ||
    rec["resolved"] !== undefined ||
    rec["new_questions"] !== undefined ||
    rec["still_open"] !== undefined
  ) {
    return [toEntry(rec)];
  }
  return [];
}

function renderInstallment(inst: Rec, label?: string): string[] {
  const lines: string[] = [];
  if (label) lines.push(label);
  for (const w of asArray(inst["whats_new"])) {
    const rec = asRec(w);
    if (typeof w === "string") lines.push(`- whats_new: ${oneLine(w)}`);
    else {
      const fact = oneLine(rec["fact"] ?? rec["text"] ?? rec["summary"] ?? rec["angle"]);
      const sources = idListOf(rec["sources"] ?? rec["article_ids"]).join(", ");
      lines.push(`- whats_new: ${fact} (sources: ${sources || "(none)"})`);
    }
  }
  for (const r of asArray(inst["resolved"])) {
    const rec = asRec(r);
    if (typeof r === "string") lines.push(`- resolved: ${oneLine(r)}`);
    else {
      const question = oneLine(rec["question"] ?? rec["text"]);
      const how = oneLine(rec["how"] ?? rec["answer"]);
      lines.push(`- resolved: ${question}${how ? ` — ${how}` : ""}`);
    }
  }
  for (const q of proseStringList(inst["new_questions"])) lines.push(`- new_question: ${oneLine(q)}`);
  for (const q of proseStringList(inst["still_open"])) lines.push(`- still_open: ${oneLine(q)}`);
  const handled = new Set(["thread_id", "threadId", "whats_new", "resolved", "new_questions", "still_open", "cited_ids"]);
  for (const [key, value] of Object.entries(inst)) {
    if (handled.has(key)) continue;
    lines.push(...genericProseLines(key, value, "- "));
  }
  return lines;
}

function renderThreads(output: unknown): string {
  const rec = asRec(output);
  const lines: string[] = [];
  if (Array.isArray(rec["links"]) || rec["links"] !== undefined) {
    for (const l of asArray(rec["links"])) {
      const link = asRec(l);
      const story = link["story"] ?? "?";
      const thread = link["thread"];
      lines.push(`story ${asStr(story)} -> ${thread === null || thread === undefined ? "NEW" : `thread ${asStr(thread)}`}`);
    }
  }
  if (Array.isArray(rec["assignments"])) {
    for (const a of asArray(rec["assignments"])) {
      const asn = asRec(a);
      const isNew = asn["is_new"] === true;
      const tid = asn["thread_id"] ?? asn["thread"] ?? "?";
      const story = asStr(asn["story"] ?? asn["label"]);
      const ids = strList(asn["article_ids"]);
      lines.push(`thread ${asStr(tid)} ${isNew ? "new" : "continued"}${story ? ` — ${story}` : ""}${ids.length ? ` [${ids.join(", ")}]` : ""}`);
    }
  }
  const installments = threadInstallmentsOf(output);
  for (const { threadId, inst } of installments) {
    lines.push(...renderInstallment(inst, threadId ? `thread ${threadId}:` : undefined));
  }
  const syntheses = rec["syntheses"] ?? rec["synthesis"];
  if (isRec(syntheses)) {
    for (const [k, v] of Object.entries(syntheses)) lines.push(...renderInstallment(asRec(v), `${k}:`));
  } else if (Array.isArray(syntheses)) {
    for (const v of syntheses) lines.push(...renderInstallment(asRec(v)));
  }
  if (Array.isArray(rec["verdicts"])) {
    for (const v of asArray(rec["verdicts"])) {
      const verdict = asRec(v);
      lines.push(`audit ${asStr(verdict["id"])}: ${verdict["supported"] === true ? "supported" : "unsupported"}${verdict["issue"] ? ` — ${oneLine(verdict["issue"])}` : ""}`);
    }
  }
  if (lines.length) return lines.join("\n");
  if (isRec(output)) {
    const traceStories = asArray(asRec(rec["trace"])["stories"]);
    if (traceStories.length) {
      for (const s of traceStories) {
        const st = asRec(s);
        lines.push(`story ${asStr(st["story_index"])} ${asStr(st["outcome"])} — ${oneLine(st["label"])}${st["proposed_thread"] !== null && st["proposed_thread"] !== undefined ? ` (thread ${asStr(st["proposed_thread"])})` : ""}`);
      }
      return lines.join("\n");
    }
  }
  return genericRender(output);
}

function genericRender(output: unknown): string {
  if (typeof output === "string") return output;
  if (output === undefined || output === null) return "(empty)";
  if (isRec(output) && typeof output["input"] === "string" && Object.keys(output).length <= 3) {
    const rest: Rec = { ...output };
    const input = rest["input"];
    delete rest["input"];
    const head = typeof input === "string" && input.length > 2000 ? `${input.slice(0, 2000)}\n... [input truncated]` : asStr(input);
    return truncate(`input:\n${head}\n\n${pretty(rest)}`);
  }
  return pretty(output);
}

export function renderOutput(
  mode: string,
  output: unknown,
  context?: unknown,
  extraClusters?: unknown,
): string {
  const m = normalizeMode(mode);
  switch (m) {
    case "select": {
      if (context !== undefined && extraClusters === undefined) {
        return renderSelectWithMaps(output, findClusterMaps([context]));
      }
      const maps = findClusterMaps([extraClusters, context, asRec(output)["clusters"]]);
      return maps.byIndex.size || maps.byArticle.size ? renderSelectWithMaps(output, maps) : renderSelect(output);
    }
    case "attribute":
      return renderAttribute(output);
    case "coherence":
      return renderCoherence(output);
    case "cluster":
      return renderCluster(output, parseClusters(extraClusters).length ? parseClusters(extraClusters) : parseClusters(context));
    case "repair":
      return renderRepair(output);
    case "write":
      return renderWrite(output);
    case "threads":
      return renderThreads(output);
    default:
      return genericRender(output);
  }
}

export function rowsOf(data: unknown): Rec[] {
  if (Array.isArray(data)) return data.filter(isRec) as Rec[];
  if (!isRec(data)) return [];
  const results = data["results"];
  if (isRec(results) && Array.isArray(results["results"])) return results["results"].filter(isRec) as Rec[];
  if (Array.isArray(results)) return results.filter(isRec) as Rec[];
  if (Array.isArray(data["result"])) return data["result"].filter(isRec) as Rec[];
  return [];
}

export function outputOfRow(row: Rec): unknown {
  const response = row["response"];
  if (typeof response === "string") return response;
  if (isRec(response) && response["output"] !== undefined) return response["output"];
  if (row["output"] !== undefined) return row["output"];
  const outputs = row["outputs"];
  if (Array.isArray(outputs) && isRec(outputs[0])) return outputs[0]["output"];
  return undefined;
}

function parseOutput(raw: unknown): Rec | undefined {
  if (isRec(raw)) return raw;
  if (typeof raw !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRec(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export interface ReplaySource {
  source: string;
  data: unknown;
}

export interface BuildPairsOptions {
  loadRunContext?: (run: number) => RunContext | undefined;
}

const CONTEXT_MODES = new Set(["select", "cluster", "attribute", "coherence", "repair", "write", "threads"]);
const SOURCE_MODES = new Set(["attribute", "coherence", "repair", "write", "threads"]);

export function buildPairs(
  sources: ReplaySource[],
  opts: BuildPairsOptions = {},
): { pairs: Pair[]; skipped: number } {
  const pairs: Pair[] = [];
  let skipped = 0;
  for (const { source, data } of sources) {
    const stem = basename(source).replace(/\.[^.]+$/, "");
    const rows = rowsOf(data);
    rows.forEach((row, rowIndex) => {
      const parsed = parseOutput(outputOfRow(row));
      if (!parsed) {
        skipped++;
        return;
      }
      const artifact = parsed["artifact"];
      const reference = parsed["reference"];
      if (artifact === undefined || artifact === null || reference === undefined || reference === null) {
        skipped++;
        return;
      }
      const vars = isRec(row["vars"]) ? row["vars"] : {};
      const mode = normalizeMode(parsed["mode"] ?? vars["mode"]);
      const runRaw = parsed["run"] ?? vars["run"];
      const run = typeof runRaw === "number" ? runRaw : Number(runRaw ?? 0);
      const id = `${mode}-${Number.isFinite(run) ? run : 0}-${stem}-${rowIndex}`;
      const contextRaw = parsed["context"] ?? parsed["input"] ?? parsed["request"] ?? parsed["inputs"];
      let runCtx: RunContext | undefined;
      if (CONTEXT_MODES.has(mode) && Number.isInteger(run) && run > 0 && opts.loadRunContext) {
        try {
          runCtx = opts.loadRunContext(run);
        } catch (e) {
          console.error(`warning: run ${run} context unavailable: ${e instanceof Error ? e.message : String(e)}`);
          runCtx = undefined;
        }
      }
      const runNum = Number.isFinite(run) ? run : 0;
      const baseContext = renderContext(contextRaw);
      if (SOURCE_MODES.has(mode)) {
        const unions = unionStorySlices(storySlicesFor(mode, artifact, contextRaw), storySlicesFor(mode, reference, contextRaw));
        if (unions.length) {
          for (const u of unions) {
            const storyKey = u.storyKey.replace(/[^A-Za-z0-9_-]+/g, "-");
            const storyId = `${mode}-${runNum}-${storyKey}-${rowIndex}`;
            const absentText = mode === "threads" ? "(thread absent)" : "(story absent)";
            const newText = u.newSlice?.present ? u.newSlice.text : absentText;
            const prodText = u.prodSlice?.present ? u.prodSlice.text : absentText;
            let context = baseContext;
            if ((mode === "write" || mode === "threads") && isIdMappingFor(contextRaw, u.storyKey)) context = "";
            if (runCtx) {
              const cited = collectCitedIds([...(u.newSlice?.citedRaw ?? []), ...(u.prodSlice?.citedRaw ?? [])]);
              const used = newText.length + prodText.length + (context ? context.length + 2 : 0);
              const remaining = PAIR_CHAR_BUDGET - used;
              if (cited.length && remaining > 80) {
                const section = renderSourcesSection(cited, runCtx, remaining);
                context = context ? `${context}\n\n${section}` : section;
              } else if (cited.length) {
                const note = "Sources\n\n[omitted: over pair character budget]";
                context = context ? `${context}\n\n${note}` : note;
              }
            }
            const maxContext = Math.max(0, PAIR_CHAR_BUDGET - newText.length - prodText.length);
            if (context.length > maxContext) context = context.slice(0, maxContext);
            const newIs = newIsForId(storyId);
            pairs.push({
              id: storyId,
              mode,
              run: runNum,
              a: newIs === "A" ? newText : prodText,
              b: newIs === "A" ? prodText : newText,
              newIs,
              context,
            });
          }
          return;
        }
      }
      const runClusters = runCtx && runCtx.clusters.length ? runCtx.clusters : undefined;
      const clusterCandidates = [runClusters, contextRaw, parsed["clusters"], artifact, reference];
      const maps = findClusterMaps(clusterCandidates);
      const renderSide = (sideOutput: unknown) => {
        if (mode === "select")
          return maps.byIndex.size || maps.byArticle.size ? renderSelectWithMaps(sideOutput, maps) : renderSelect(sideOutput);
        if (mode === "cluster") return renderCluster(sideOutput, runClusters);
        return renderOutput(mode, sideOutput, contextRaw);
      };
      const newText = renderSide(artifact);
      const prodText = renderSide(reference);
      const prefixParts: string[] = [];
      if (baseContext) prefixParts.push(baseContext);
      if (mode === "select" && runClusters) {
        const picked = new Set<number>([...pickedIndices(artifact), ...pickedIndices(reference)]);
        const section = notPickedSection(runClusters, picked);
        if (section) prefixParts.push(section);
      }
      let context = prefixParts.join("\n\n");
      if (mode && SOURCE_MODES.has(mode) && runCtx) {
        const cited = collectCitedIds([artifact, reference]);
        const used = newText.length + prodText.length + (context ? context.length + 2 : 0);
        const remaining = PAIR_CHAR_BUDGET - used;
        if (cited.length && remaining > 80) {
          const section = renderSourcesSection(cited, runCtx, remaining);
          context = context ? `${context}\n\n${section}` : section;
        } else if (cited.length) {
          const note = "Sources\n\n[omitted: over pair character budget]";
          context = context ? `${context}\n\n${note}` : note;
        }
      }
      const maxContext = Math.max(0, PAIR_CHAR_BUDGET - newText.length - prodText.length);
      if (context.length > maxContext) context = context.slice(0, maxContext);
      const newIs = newIsForId(id);
      pairs.push({
        id,
        mode,
        run: Number.isFinite(run) ? run : 0,
        a: newIs === "A" ? newText : prodText,
        b: newIs === "A" ? prodText : newText,
        newIs,
        context,
      });
    });
  }
  return { pairs, skipped };
}

function main(argv: string[]): void {
  const args = argv.slice(2);
  let outPath: string | undefined;
  let noContext = false;
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" && args[i + 1]) {
      outPath = args[++i];
    } else if (a.startsWith("--out=")) {
      outPath = a.slice("--out=".length);
    } else if (a === "--no-context") {
      noContext = true;
    } else if (!a.startsWith("-")) {
      files.push(a);
    }
  }
  if (!files.length) throw new Error("usage: node pairs.ts <replay-output.json> [...] [--out <pairs.json>] [--no-context]");
  const sources = files.map((f) => ({ source: f, data: JSON.parse(readFileSync(f, "utf8")) as unknown }));
  const loadRunContext = noContext ? undefined : createRunContextCache(fetchRunContext);
  const { pairs, skipped } = buildPairs(sources, loadRunContext ? { loadRunContext } : {});
  const dir = dirname(fileURLToPath(import.meta.url));
  const dest = outPath ? resolve(outPath) : resolve(exportDataDir(dir), "pairs.json");
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, `${JSON.stringify(pairs, null, 2)}\n`);
  const byMode = new Map<string, number>();
  for (const p of pairs) byMode.set(p.mode, (byMode.get(p.mode) ?? 0) + 1);
  console.log(`wrote ${pairs.length} pairs to ${dest}`);
  for (const mode of [...byMode.keys()].sort()) console.log(`${mode}: ${byMode.get(mode)}`);
  console.log(`skipped (no artifact): ${skipped}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv);
