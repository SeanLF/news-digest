import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import type { Tag } from "../../../digest/src/cluster/tags.ts";

export interface Run {
  run: number;
  ids: string[];
  titles: Record<string, string>;
  summaries: Record<string, string>;
  tags: Record<string, Tag>;
  clusters: { story: string; article_ids: string[] }[];
  selected: Record<string, string[]>;
}
export type Candidate = (run: Run) => { article_ids: string[] }[] | Promise<{ article_ids: string[] }[]>;
interface Label {
  run: number;
  cluster: number;
  core: string[];
  intruders: string[];
}
const lines = <T>(p: string) => readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);

export async function score(cluster: Candidate, dir: string) {
  const labels = lines<Label>(`${dir}/labels.jsonl`);
  const t = { clusters: 0, intruders: 0, kept: 0, core: 0, lost: 0, broken: 0, mixedBefore: 0, mixedAfter: 0, added: 0 };
  for (const run of lines<Run>(`${dir}/articles.jsonl`)) {
    const mine = labels.filter((l) => l.run === run.run);
    if (!mine.length) continue;
    const out = (await cluster(run)).map((c) => new Set(c.article_ids));
    for (const l of mine) {
      const overlap = (s: Set<string>) => l.core.filter((a) => s.has(a)).length;
      const home = out.reduce((b, s) => (overlap(s) > overlap(b) ? s : b), new Set<string>());
      const kept = l.intruders.filter((a) => home.has(a)).length;
      const lost = l.core.length - overlap(home);
      const before = new Set(run.selected[String(l.cluster)]);
      t.clusters++;
      t.intruders += l.intruders.length;
      t.kept += kept;
      t.core += l.core.length;
      t.lost += lost;
      t.broken += Number(lost >= 2);
      t.mixedBefore += Number(l.intruders.length > 0);
      t.mixedAfter += Number(kept > 0);
      t.added += [...home].filter((a) => !before.has(a)).length;
    }
  }
  const pc = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;
  return {
    ...t,
    intrudersRemoved: pc(t.intruders - t.kept, t.intruders),
    coreLost: pc(t.lost, t.core),
    mixed: `${pc(t.mixedBefore, t.clusters)} -> ${pc(t.mixedAfter, t.clusters)}`,
    coreBrokenOff2Plus: pc(t.broken, t.clusters),
  };
}

if (import.meta.main) {
  const [file, dir] = process.argv.slice(2);
  const { cluster } = (await import(pathToFileURL(resolve(file!)).href)) as { cluster: Candidate };
  console.log(JSON.stringify(await score(cluster, dir!), null, 1));
}
