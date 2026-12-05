import { z } from "zod";
import type { Claim, CoherenceReport } from "./coherence.ts";
import type { Draft } from "./draft.ts";
import { leaksInternalId } from "./leaks.ts";
import { itemIds, normHeadline, resultMatches } from "./match.ts";

export const FIELDS = ["headline", "summary", "why_it_matters"] as const;
export type Field = (typeof FIELDS)[number];

export interface RepairRequest {
  article_ids: string[];
  failed_fields: Field[];
  reason: string;
  fields: Record<Field, string>;
}
export interface Resolution {
  article_ids: string[];
  status: "repaired" | "guard_failed" | "recheck_failed";
  recheck_pass: boolean;
  patched_fields: Partial<Record<Field, string>>;
  guard?: string;
  claims?: Claim[];
}
export interface ResolutionDoc {
  input: string;
  results: Resolution[];
  recheck?: CoherenceReport;
  fault?: string;
}

const Patch = z.object({
  article_ids: z.array(z.string()),
  action: z.string().optional(),
  headline: z.string().optional(),
  summary: z.string().optional(),
  why_it_matters: z.string().optional(),
});
export const RepairedSchema = z.object({ results: z.array(Patch) });

export function buildRepairRequests(draft: Draft, report: CoherenceReport): RepairRequest[] {
  const failed = report.results.filter((r) => !r.pass);
  const out: RepairRequest[] = [];
  for (const item of [...draft.must_know, ...draft.should_know]) {
    const ids = itemIds(item.sources);
    const matches = failed.filter((r) => resultMatches(r, ids, normHeadline(item.headline)));
    if (!matches.length) continue;
    const fields = new Set<Field>();
    let usable = true;
    for (const m of matches) {
      const f = m.failed_fields ?? [];
      if (!f.length) usable = false;
      f.forEach((x) => fields.add(x));
    }
    if (!usable || !fields.size) continue;
    out.push({
      article_ids: [...ids].toSorted(),
      failed_fields: [...fields].toSorted(),
      reason: matches.map((m) => m.reason).join("; "),
      fields: { headline: item.headline, summary: item.summary, why_it_matters: item.why_it_matters ?? "" },
    });
  }
  return out;
}

export const repairKey = (ids: string[]) => [...new Set(ids)].toSorted().join(",");

export function applyRepairs(requests: RepairRequest[], repaired: z.infer<typeof RepairedSchema>): Resolution[] {
  const merged = new Map<string, Partial<Record<Field, string>>>();
  for (const r of repaired.results) {
    if (!r.article_ids.length) continue;
    const m = merged.get(repairKey(r.article_ids)) ?? {};
    for (const f of FIELDS) if (r[f] !== undefined) m[f] = r[f];
    merged.set(repairKey(r.article_ids), m);
  }
  return requests.map((req) => {
    const base = { article_ids: req.article_ids, recheck_pass: false, patched_fields: {} };
    const patch = merged.get(repairKey(req.article_ids));
    if (!patch) return { ...base, status: "guard_failed", guard: "missing from repaired output" };
    const present = FIELDS.filter((f) => patch[f] !== undefined);
    if (present.join() !== [...req.failed_fields].toSorted((a, b) => FIELDS.indexOf(a) - FIELDS.indexOf(b)).join())
      return {
        ...base,
        status: "guard_failed",
        guard: `repaired fields ${present.join(",")} do not match flagged ${req.failed_fields.join(",")}`,
      };
    for (const f of present) {
      const v = patch[f] ?? "";
      if (!v.trim()) return { ...base, status: "guard_failed", guard: `${f} is empty` };
      if (leaksInternalId(v)) return { ...base, status: "guard_failed", guard: `${f} leaks an internal id` };
    }
    return {
      ...base,
      status: "recheck_failed",
      patched_fields: Object.fromEntries(present.map((f) => [f, patch[f]!])),
    };
  });
}

export function resolveRepairs(applied: Resolution[], recheck: CoherenceReport, scoped: Draft): Resolution[] {
  const stories = [...scoped.must_know, ...scoped.should_know];
  return applied.map((a) => {
    if (a.status !== "recheck_failed") return a;
    const story = stories.find((s) => repairKey(s.sources.map((x) => x.article_id)) === repairKey(a.article_ids));
    if (!story) return a;
    const hits = recheck.results.filter((r) => resultMatches(r, itemIds(story.sources), normHeadline(story.headline)));
    if (!hits.length || !hits.every((r) => r.pass)) return a;
    const claims = hits.flatMap((r) => r.claims ?? []);
    return { ...a, status: "repaired", recheck_pass: true, ...(claims.length ? { claims } : {}) };
  });
}
