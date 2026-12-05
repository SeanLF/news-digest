import { readFileSync } from "node:fs";
import { FEED_USER_AGENT, getFeed } from "../activities/run.ts";
import { activeSources, parseArticles } from "../fetch/feeds.ts";
import { restoredSummaries } from "../gate/refetch.ts";
import { dbUrl, openDb } from "../store/db.ts";
import { mapBounded } from "../workflow/bounded.ts";

const runId = Number(process.argv[2]);
if (!Number.isInteger(runId))
  throw new Error("usage: refetch-summaries <run id> (DIGEST_DATABASE_URL names a scratch copy)");
const db = openDb(dbUrl());
const stored = await db.all<{ id: number; source_id: string; url: string; summary: string | null }>(
  "SELECT id, source_id, url, summary FROM articles WHERE run_id=$1",
  [runId],
);
const ids = new Set(stored.map((a) => a.source_id));
const sources = activeSources(
  JSON.parse(readFileSync(process.env["SOURCES_FILE"] ?? "/app/sources.json", "utf8")),
).filter((s) => ids.has(s.id));
const fetched = await mapBounded(sources, 8, async (s) => {
  const res = await getFeed(s.url, s.user_agent ?? FEED_USER_AGENT);
  if (res.status < 200 || res.status > 299) throw new Error(`${s.id}: HTTP ${res.status}`);
  return parseArticles(res.body).map((a) => ({ url: a.url, summary: a.summary }));
});
const live = fetched.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
const r = restoredSummaries(stored, live);
await db.tx(async (t) => {
  for (const u of r.updates) await t.run("UPDATE articles SET summary=$1 WHERE id=$2", [u.summary, u.id]);
}, `refetch ${runId}`);
console.log(
  JSON.stringify({
    articles: stored.length,
    restored: r.updates.length,
    unchanged: r.unchanged,
    changed: r.changed,
    missing: r.missing,
    feedsFailed: fetched.flatMap((x) => (x.status === "rejected" ? [String(x.reason).slice(0, 120)] : [])),
  }),
);
process.exit(0);
