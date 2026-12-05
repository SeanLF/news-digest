import { STORY_ID } from "../contracts/plan.ts";
import type { Mode } from "./stage-replay.ts";

type Scores = Record<string, number>;
interface Clusters {
  clusters: { article_ids: string[] }[];
}
interface Pick {
  cluster_index: number;
  article_ids: string[];
}
interface Selected {
  must_know: Pick[];
  should_know: Pick[];
}
interface Report {
  results: { story_id?: string; article_ids: string[]; pass: boolean; headline: string }[];
}
interface Attribution {
  stories: Record<
    string,
    { claims: { field: string; text: string; supported_by: string[]; differs: { article_id: string }[] }[] }
  >;
}

const jaccard = (a: Set<unknown>, b: Set<unknown>): number =>
  a.size + b.size === 0 ? 1 : [...a].filter((x) => b.has(x)).length / new Set([...a, ...b]).size;

function pairs(c: Clusters): Set<string> {
  const s = new Set<string>();
  for (const { article_ids } of c.clusters) {
    const ids = article_ids.toSorted();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) s.add(`${ids[i]}|${ids[j]}`);
  }
  return s;
}

export function scoreCluster(out: Clusters, ref: Clusters): Scores {
  const p = pairs(out),
    r = pairs(ref);
  const kept = [...r].filter((x) => p.has(x)).length;
  return {
    keeps: r.size ? kept / r.size : 1,
    adds: r.size ? (p.size - kept) / r.size : 0,
    clusters: out.clusters.length,
    refClusters: ref.clusters.length,
  };
}

const kept = (refs: Pick[], outs: Pick[]): number => {
  const ids = new Set(outs.flatMap((p) => p.article_ids));
  return refs.length ? refs.filter((p) => p.article_ids.some((a) => ids.has(a))).length / refs.length : 1;
};

export function scoreSelect(out: Selected, ref: Selected): Scores {
  const must = (s: Selected) => new Set(s.must_know.map((x) => x.cluster_index));
  const all = (s: Selected) => new Set([...s.must_know, ...s.should_know].map((x) => x.cluster_index));
  const picks = (s: Selected) => [...s.must_know, ...s.should_know];
  return {
    mustAgree: jaccard(must(out), must(ref)),
    pickedAgree: jaccard(all(out), all(ref)),
    mustKept: kept(ref.must_know, out.must_know),
    pickedKept: kept(picks(ref), picks(out)),
    must: out.must_know.length,
    picked: all(out).size,
  };
}

const articleKey = (r: { article_ids: string[] }): string => r.article_ids.toSorted().join(",");
const sameSet = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.toSorted().join() === b.toSorted().join();

export interface CoherenceScores {
  stories: number;
  disagree: number;
  misses: number;
  extras: number;
  unmatched: number;
  missed: string[];
  extra: string[];
}
export function scoreCoherence(out: Report, ref: Report): CoherenceScores {
  const byId = out.results.every((r) => r.story_id) && ref.results.every((r) => r.story_id);
  const key = (r: Report["results"][number]) => (byId ? r.story_id! : articleKey(r));
  const o = new Map(out.results.map((r) => [key(r), r]));
  let disagree = 0,
    unmatched = 0;
  const missed: string[] = [],
    extra: string[] = [];
  for (const r of ref.results) {
    const x = o.get(key(r));
    if (!x) {
      unmatched++;
      continue;
    }
    if (x.pass !== r.pass) disagree++;
    if (!r.pass && x.pass) missed.push(r.headline);
    if (r.pass && !x.pass) extra.push(r.headline);
  }
  const n = ref.results.length - unmatched;
  return {
    stories: n,
    disagree: n ? disagree / n : 0,
    misses: missed.length,
    extras: extra.length,
    unmatched,
    missed,
    extra,
  };
}

export function scoreAttribute(out: Attribution, ref: Attribution): Scores {
  let claims = 0,
    identical = 0,
    differs = 0,
    refDiffers = 0;
  const sameKeys = Object.keys(ref.stories).every((k) => STORY_ID.test(k));
  const pooled = Object.values(out.stories).flatMap((s) => s.claims);
  for (const [k, s] of Object.entries(ref.stories)) {
    const oc = new Map(
      (sameKeys ? (out.stories[k]?.claims ?? []) : pooled).map((c) => [`${c.field}\u0000${c.text}`, c]),
    );
    for (const c of s.claims) {
      const x = oc.get(`${c.field}\u0000${c.text}`);
      claims++;
      if (!x) continue;
      differs += x.differs.length;
      refDiffers += c.differs.length;
      if (
        sameSet(x.supported_by, c.supported_by) &&
        sameSet(
          x.differs.map((d) => d.article_id),
          c.differs.map((d) => d.article_id),
        )
      )
        identical++;
    }
  }
  return { claims, identical: claims ? identical / claims : 1, differs, refDiffers };
}

export function score(mode: Mode, out: unknown, ref: unknown): { scores: Scores; missed?: string[]; extra?: string[] } {
  if (mode === "cluster") return { scores: scoreCluster(out as Clusters, ref as Clusters) };
  if (mode === "select") return { scores: scoreSelect(out as Selected, ref as Selected) };
  if (mode === "attribute") return { scores: scoreAttribute(out as Attribution, ref as Attribution) };
  const { missed, extra, ...scores } = scoreCoherence(out as Report, ref as Report);
  return { scores, missed, extra };
}

export type Rule = Record<string, { min?: number; max?: number }>;
export function breaches(scores: Scores, rule: Rule): string[] {
  const out: string[] = [];
  for (const [k, { min, max }] of Object.entries(rule)) {
    const v = scores[k];
    if (v === undefined) out.push(`${k}: no such score`);
    else if (min !== undefined && v < min) out.push(`${k} ${v} < ${min}`);
    else if (max !== undefined && v > max) out.push(`${k} ${v} > ${max}`);
  }
  return out;
}
