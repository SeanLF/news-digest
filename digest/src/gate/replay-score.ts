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

const REPAIR_FIELDS = ["headline", "summary", "why_it_matters"] as const;

interface RepairResultLike {
  story_id?: string;
  article_ids?: string[];
  action?: string;
  status?: string;
  patched_fields?: Partial<Record<string, string>>;
  headline?: string;
  summary?: string;
  why_it_matters?: string;
}
interface RepairDocLike {
  fault?: string;
  results?: RepairResultLike[];
}
interface CanonRequest {
  story_id?: string | undefined;
  article_ids: string[];
  failed_fields: string[];
  failure_kinds: Partial<Record<string, string>>;
  fields: Partial<Record<string, string>>;
}
const asRepairDoc = (x: unknown): RepairDocLike | undefined => (x !== null && typeof x === "object" ? x : undefined);
const articleKeyOf = (ids: string[] | undefined): string => [...new Set(ids ?? [])].toSorted().join(",");
const sameArticles = (a: string[] | undefined, b: string[] | undefined): boolean =>
  !!a?.length && !!b?.length && articleKeyOf(a) === articleKeyOf(b);
function patchedOf(r: RepairResultLike): Partial<Record<string, string>> {
  if (r.patched_fields) return r.patched_fields;
  const out: Partial<Record<string, string>> = {};
  for (const f of REPAIR_FIELDS) if (typeof r[f] === "string") out[f] = r[f];
  return out;
}
function canonFromDoc(doc: RepairDocLike | undefined): CanonRequest[] {
  return (doc?.results ?? []).map((r) => ({
    story_id: r.story_id,
    article_ids: r.article_ids ?? [],
    failed_fields: Object.keys(patchedOf(r)).toSorted(),
    failure_kinds: {},
    fields: {},
  }));
}
function canonFromRequest(request: unknown): CanonRequest[] {
  if (!Array.isArray(request) || !request.length) return [];
  return (request as CanonRequest[]).map((r) => ({
    story_id: r.story_id,
    article_ids: [...new Set(r.article_ids ?? [])].toSorted(),
    failed_fields: (r.failed_fields ?? []).filter((f) => f !== "reporting_varies"),
    failure_kinds: r.failure_kinds ?? {},
    fields: r.fields ?? {},
  }));
}
const canonRequests = (
  outDoc: RepairDocLike | undefined,
  refDoc: RepairDocLike | undefined,
  request: unknown,
): CanonRequest[] => {
  const explicit = canonFromRequest(request);
  if (explicit.length) return explicit;
  const fromRef = canonFromDoc(refDoc);
  return fromRef.length ? fromRef : canonFromDoc(outDoc);
};
function findRepairResult(
  results: RepairResultLike[],
  canon: CanonRequest,
  used: Set<number>,
): RepairResultLike | undefined {
  const find = (pred: (r: RepairResultLike) => boolean): number => results.findIndex((r, i) => !used.has(i) && pred(r));
  let idx = canon.story_id ? find((r) => r.story_id === canon.story_id) : -1;
  if (idx < 0) idx = find((r) => sameArticles(r.article_ids, canon.article_ids));
  if (idx >= 0) used.add(idx);
  return idx >= 0 ? results[idx] : undefined;
}
const normalizeAction = (raw: string | undefined): "correct" | "delete" | undefined => {
  const v = (raw ?? "").toLowerCase();
  if (v.includes("delet")) return "delete";
  if (v.includes("correct")) return "correct";
  return undefined;
};
const wordTokens = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
function actionOf(
  r: RepairResultLike | undefined,
  field: string,
  original: string | undefined,
): "correct" | "delete" | undefined {
  if (!r) return undefined;
  const patched = patchedOf(r)[field];
  if (patched === undefined) return undefined;
  const explicit = normalizeAction(r.action);
  if (explicit) return explicit;
  if (original === undefined) return undefined;
  const before = new Set(wordTokens(original));
  return wordTokens(patched).some((t) => !before.has(t)) ? "correct" : "delete";
}

export function scoreRepair(out: unknown, ref: unknown, request?: unknown): Scores {
  const outDoc = asRepairDoc(out);
  const refDoc = asRepairDoc(ref);
  const canon = canonRequests(outDoc, refDoc, request);
  if (!outDoc || outDoc.fault) return { failed: 1, storiesCovered: 0, kindMatch: 0, refAgree: 0 };
  const outResults = outDoc.results ?? [];
  const refResults = refDoc?.results ?? [];
  let failed = outResults.some((r) => r.status === "guard_failed") ? 1 : 0;
  const usedOut = new Set<number>();
  const usedRef = new Set<number>();
  const outMatched = canon.map((c) => findRepairResult(outResults, c, usedOut));
  const refMatched = canon.map((c) => findRepairResult(refResults, c, usedRef));
  const known = new Set(canon.flatMap((c) => (c.story_id ? [c.story_id] : [])));
  let covered = 0,
    agreed = 0,
    kindTotal = 0,
    kindHit = 0,
    claimTotal = 0,
    claimHit = 0;
  canon.forEach((c, i) => {
    const r = outMatched[i];
    const refResult = refMatched[i];
    if (r?.story_id && known.size && !known.has(r.story_id)) failed = 1;
    const keys = r ? Object.keys(patchedOf(r)).toSorted() : [];
    if (keys.length && keys.join() !== [...c.failed_fields].toSorted().join()) failed = 1;
    if (r && r.status !== "guard_failed" && c.failed_fields.some((f) => patchedOf(r)[f] !== undefined)) covered++;
    let storyAgree = true;
    for (const f of c.failed_fields) {
      const outAction = actionOf(r, f, c.fields[f]);
      const refAction = actionOf(refResult, f, c.fields[f]);
      if (outAction !== refAction) storyAgree = false;
      const kind = c.failure_kinds[f];
      const expected = kind === "contradicted" ? "correct" : kind === "unsupported" ? "delete" : undefined;
      const hit = outAction !== undefined && (outAction === expected || outAction === refAction);
      claimTotal++;
      if (hit) claimHit++;
      if (expected) {
        kindTotal++;
        if (hit) kindHit++;
      }
    }
    if (storyAgree) agreed++;
  });
  if (!canon.length) return { failed, storiesCovered: 1, kindMatch: 1, refAgree: 1 };
  return {
    failed,
    storiesCovered: covered / canon.length,
    kindMatch: kindTotal ? kindHit / kindTotal : claimTotal ? claimHit / claimTotal : 1,
    refAgree: agreed / canon.length,
  };
}

export function scoreWrite(out: unknown): Scores {
  const stories = (out as { stories?: unknown } | null)?.stories;
  return { failed: Array.isArray(stories) && stories.length ? 0 : 1 };
}

export function scoreThreads(out: unknown): Scores {
  return { failed: Array.isArray(out) ? 0 : 1 };
}

export function score(
  mode: Mode,
  out: unknown,
  ref: unknown,
  request?: unknown,
): { scores: Scores; missed?: string[]; extra?: string[] } {
  if (mode === "cluster") return { scores: scoreCluster(out as Clusters, ref as Clusters) };
  if (mode === "select") return { scores: scoreSelect(out as Selected, ref as Selected) };
  if (mode === "attribute") return { scores: scoreAttribute(out as Attribution, ref as Attribution) };
  if (mode === "repair") return { scores: scoreRepair(out, ref, request) };
  if (mode === "write") return { scores: scoreWrite(out) };
  if (mode === "threads") return { scores: scoreThreads(out) };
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
