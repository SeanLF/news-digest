import { createRequire } from "node:module";
import { mergeSameStory } from new URL("../../../digest/src/cluster/join.ts", import.meta.url);
import { cosine, tokenize, type SparseVec } from "../../../digest/src/cluster/tfidf.ts";
const { agnes } = createRequire(new URL("../../../digest/src/cluster/join.ts", import.meta.url))("ml-hclust");
// entities, keywords and primary_event all weigh 1; term count is 1 + ln(tf); idf and average linkage as deployed
export const cluster = (r: any) => {
  const T = Number(process.env["T"] ?? 0.8);
  const n = r.ids.length;
  const counts: Map<string, number>[] = r.ids.map((id: string, i: number) => {
    const t = r.tags[id];
    const toks = t ? tokenize([...t.entities, ...t.keywords, t.primary_event].join(" ")) : [];
    const c = new Map<string, number>();
    for (const x of toks.length ? toks : [`notags${i}`]) c.set(x, (c.get(x) ?? 0) + 1);
    return c;
  });
  const df = new Map<string, number>();
  for (const c of counts) for (const x of c.keys()) df.set(x, (df.get(x) ?? 0) + 1);
  const vecs: SparseVec[] = counts.map((c) => {
    const v = new Map([...c].map(([x, tf]) => [x, (1 + Math.log(tf)) * (Math.log((1 + n) / (1 + df.get(x)!)) + 1)] as const));
    const norm = Math.hypot(...v.values());
    return new Map([...v].map(([x, w]) => [x, w / norm]));
  });
  const d = vecs.map((a, i) => vecs.map((b, j) => (i === j ? 0 : Math.max(0, 1 - cosine(a, b)))));
  const groups: number[][] = agnes(d, { method: "average", isDistanceMatrix: true }).cut(T)
    .map((c: any) => c.indices().toSorted((a: number, b: number) => a - b)).toSorted((a: number[], b: number[]) => a[0]! - b[0]!);
  return mergeSameStory(groups.map((g, k) => {
    const ids = g.map((i) => r.ids[i]);
    const m = new Map<string, number>();
    for (const a of ids) { const e = r.tags[a]?.primary_event; if (e) m.set(e, (m.get(e) ?? 0) + 1); }
    const top = [...m].reduce((b, x) => (x[1] > b[1] ? x : b), ["", 0] as [string, number])[0];
    return { story: top || `cluster ${k + 1}`, article_ids: ids };
  }));
};
