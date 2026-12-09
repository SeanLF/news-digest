import { z } from "zod";
import { failedAngles, failsStory, storyFieldFailures, type Claim, type CoherenceReport } from "./coherence.ts";
import type { Draft } from "./draft.ts";
import { leaksInternalId } from "./leaks.ts";
import type { StoryId } from "./plan.ts";

export const FIELDS = ["headline", "summary", "why_it_matters"] as const;
export type Field = (typeof FIELDS)[number];

export interface RepairRequest {
  story_id: StoryId;
  article_ids: string[];
  failed_fields: Field[];
  reason: string;
  failure_kinds: Partial<Record<Field, "contradicted" | "unsupported">>;
  fields: Record<Field, string>;
}
export interface Resolution {
  story_id: StoryId;
  article_ids: string[];
  status: "repaired" | "guard_failed" | "recheck_failed";
  recheck_pass: boolean;
  patched_fields: Partial<Record<Field, string>>;
  guard?: string;
  claims?: Claim[];
}
export interface DroppedAngles {
  story_id: StoryId;
  article_ids: string[];
}
export interface ResolutionDoc {
  input: string;
  results: Resolution[];
  dropped_angles?: DroppedAngles[];
  recheck?: CoherenceReport;
  fault?: string;
}

const Patch = z.object({
  story_id: z.string(),
  action: z.string().optional(),
  headline: z.string().optional(),
  summary: z.string().optional(),
  why_it_matters: z.string().optional(),
});
export const RepairedSchema = z.object({ results: z.array(Patch) });

export function buildRepairRequests(draft: Draft, report: CoherenceReport): RepairRequest[] {
  const failed = report.results.filter(failsStory);
  const out: RepairRequest[] = [];
  for (const item of [...draft.must_know, ...draft.should_know]) {
    const matches = failed.filter((r) => r.story_id === item.story_id);
    if (!matches.length) continue;
    const fields = new Set<Field>();
    const failure_kinds: Partial<Record<Field, "contradicted" | "unsupported">> = {};
    let usable = true;
    for (const m of matches) {
      const f = storyFieldFailures(m);
      if (!f.length) usable = false;
      for (const x of f) {
        fields.add(x);
        const kind = m.failure_kinds?.[x];
        if (kind && (kind === "contradicted" || failure_kinds[x] !== "contradicted")) failure_kinds[x] = kind;
      }
    }
    if (!usable || !fields.size) continue;
    out.push({
      story_id: item.story_id,
      article_ids: [...new Set(item.sources.map((s) => s.article_id))].toSorted(),
      failed_fields: [...fields].toSorted(),
      reason: matches.map((m) => m.reason).join("; "),
      failure_kinds,
      fields: { headline: item.headline, summary: item.summary, why_it_matters: item.why_it_matters ?? "" },
    });
  }
  return out;
}

export function droppedAngles(draft: Draft, report: CoherenceReport): DroppedAngles[] {
  return [...draft.must_know, ...draft.should_know].flatMap((item) => {
    const failed = failedAngles(report.results, item.story_id);
    const ids = [
      ...new Set(
        (item.reporting_varies ?? []).flatMap((e) => (e.article_id && failed.has(e.article_id) ? [e.article_id] : [])),
      ),
    ];
    return ids.length ? [{ story_id: item.story_id, article_ids: ids }] : [];
  });
}

export function applyRepairs(requests: RepairRequest[], repaired: z.infer<typeof RepairedSchema>): Resolution[] {
  const merged = new Map<string, Partial<Record<Field, string>>>();
  for (const r of repaired.results) {
    if (!r.story_id) continue;
    const m = merged.get(r.story_id) ?? {};
    for (const f of FIELDS) if (r[f] !== undefined) m[f] = r[f];
    merged.set(r.story_id, m);
  }
  return requests.map((req) => {
    const base = { story_id: req.story_id, article_ids: req.article_ids, recheck_pass: false, patched_fields: {} };
    const patch = merged.get(req.story_id);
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
  const scopedIds = new Set([...scoped.must_know, ...scoped.should_know].map((s) => s.story_id));
  return applied.map((a) => {
    if (a.status !== "recheck_failed" || !scopedIds.has(a.story_id)) return a;
    const hits = recheck.results.filter((r) => r.story_id === a.story_id);
    if (!hits.length || !hits.every((r) => r.pass)) return a;
    const claims = hits.flatMap((r) => r.claims ?? []);
    return { ...a, status: "repaired", recheck_pass: true, ...(claims.length ? { claims } : {}) };
  });
}
