import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Headline, RunData, Story, Tags } from "./filters.ts";
import { exportDataDir, mainCheckoutDir } from "./paths.ts";

const DIR = dirname(fileURLToPath(import.meta.url));
const RUNS = [379, 380, 381];

type Tag = Tags;
type Cluster = { story: string; article_ids: string[] };

function fetchArtifact(main: string, run: number, name: string): string {
  const sql = `SELECT content FROM artifacts WHERE run_id=${run} AND name='${name.replaceAll("'", "''")}' AND status='current';\n`;
  const r = spawnSync(join(main, "bin/psql"), ["-At", "-v", "ON_ERROR_STOP=1"], {
    cwd: main,
    input: sql,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`bin/psql failed for run ${run} ${name}: ${r.stderr}`);
  if (!r.stdout.trim()) throw new Error(`no current artifact ${name} for run ${run}`);
  return r.stdout;
}

function parseHeadlines(text: string): Headline[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  return lines.map((line, i) => {
    const m = line.match(/^(\d{4}-\d{2}-\d{2}) \| ([^:]+): (.*)$/);
    if (!m) throw new Error(`unparseable headline line ${i + 1}: ${line}`);
    return { line: i + 1, date: m[1]!, tier: m[2]!.trim(), text: m[3]! };
  });
}

function resolveClusterIndex(clusters: Cluster[], storyIds: string[]): number | undefined {
  const owner = new Map<string, number>();
  clusters.forEach((c, i) => c.article_ids.forEach((a) => owner.has(a) || owner.set(a, i)));
  const counts = new Map<number, number>();
  for (const a of new Set(storyIds)) {
    const h = owner.get(a);
    if (h !== undefined) counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  let best: number | undefined;
  for (const [h, n] of counts) if (best === undefined || n > (counts.get(best) ?? 0)) best = h;
  return best;
}

function aggregateTags(
  clusterIndex: number | undefined,
  clusters: Cluster[],
  tagsById: Record<string, Tag>,
): { tags: Tags; mapped: boolean; withTags: boolean } {
  if (clusterIndex === undefined) return { tags: { entities: [], keywords: [], primary_event: "" }, mapped: false, withTags: false };
  const cluster = clusters[clusterIndex]!;
  const entities: string[] = [];
  const keywords: string[] = [];
  const seenEntities = new Set<string>();
  const seenKeywords = new Set<string>();
  const peCounts = new Map<string, number>();
  let found = false;
  for (const aid of cluster.article_ids) {
    const tag = tagsById[aid];
    if (!tag) continue;
    found = true;
    for (const e of tag.entities ?? []) {
      const k = e.trim().toLowerCase();
      if (k && !seenEntities.has(k)) {
        seenEntities.add(k);
        entities.push(e);
      }
    }
    for (const kw of tag.keywords ?? []) {
      const k = kw.trim().toLowerCase();
      if (k && !seenKeywords.has(k)) {
        seenKeywords.add(k);
        keywords.push(kw);
      }
    }
    const pe = (tag.primary_event ?? "").trim();
    if (pe) peCounts.set(pe, (peCounts.get(pe) ?? 0) + 1);
  }
  let primary = "";
  let best = 0;
  for (const [pe, n] of peCounts) if (n > best) { primary = pe; best = n; }
  if (!primary) primary = cluster.story ?? "";
  return { tags: { entities, keywords, primary_event: primary }, mapped: true, withTags: found };
}

function citedIds(story: Record<string, unknown>): string[] {
  const raw = (story["sources"] as unknown[]) ?? (story["article_ids"] as unknown[]) ?? [];
  return raw.flatMap((x) => {
    if (typeof x === "string") return [x];
    if (x && typeof x === "object" && typeof (x as Record<string, unknown>)["article_id"] === "string")
      return [(x as Record<string, unknown>)["article_id"] as string];
    return [];
  });
}

function buildRun(main: string, run: number): { data: RunData; mapped: number; withTags: number } {
  const headlines = parseHeadlines(fetchArtifact(main, run, "recent_digest_headlines.txt"));
  const selections = JSON.parse(fetchArtifact(main, run, "selections.json")) as Record<string, unknown[]>;
  const clustersDoc = JSON.parse(fetchArtifact(main, run, "clusters.json")) as { clusters: Cluster[] };
  const clusters = clustersDoc.clusters ?? [];
  const tagsDoc = JSON.parse(fetchArtifact(main, run, "cluster_tags.json")) as { tags?: Record<string, Tag> };
  const tagsById = tagsDoc.tags ?? (tagsDoc as unknown as Record<string, Tag>);
  let selected: Record<string, { cluster_index?: number }[]> = {};
  try {
    selected = JSON.parse(fetchArtifact(main, run, "selected.json")) as Record<string, { cluster_index?: number }[]>;
  } catch {
    selected = {};
  }
  const stories: Story[] = [];
  let mapped = 0;
  let withTags = 0;
  for (const tier of ["must_know", "should_know"] as const) {
    const picks = (selections[tier] ?? []) as Record<string, unknown>[];
    picks.forEach((pick, i) => {
      const cited = citedIds(pick);
      const byCitation = resolveClusterIndex(clusters, cited);
      const fallback = selected[tier]?.[i]?.cluster_index;
      const clusterIndex =
        byCitation ??
        (fallback !== undefined && fallback >= 0 && fallback < clusters.length ? fallback : undefined);
      const agg = aggregateTags(clusterIndex, clusters, tagsById);
      if (agg.mapped) mapped++;
      if (agg.withTags) withTags++;
      stories.push({
        key: `${tier}-${i}`,
        headline: typeof pick["headline"] === "string" ? pick["headline"] : "",
        summary: typeof pick["summary"] === "string" ? pick["summary"] : "",
        tags: agg.tags,
      });
    });
  }
  return { data: { run, headlines, stories }, mapped, withTags };
}

function main(): void {
  const mainDir = mainCheckoutDir(DIR);
  const outDir = exportDataDir(DIR);
  mkdirSync(outDir, { recursive: true });
  for (const run of RUNS) {
    const { data, mapped, withTags } = buildRun(mainDir, run);
    const path = join(outDir, `run-${run}.json`);
    writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
    console.log(
      `run ${run}: ${data.headlines.length} headlines, ${data.stories.length} stories, ${mapped} mapped to a cluster, ${withTags} with cluster tags -> ${path}`,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
