import { z } from "zod";
import type { Draft } from "./draft.ts";
import { STORY_ID } from "./plan.ts";
export const COHERENCE_FIELDS = ["headline", "summary", "why_it_matters"] as const;
export const FAILURE_KINDS = ["contradicted", "unsupported"] as const;
export const Claim = z.object({ field: z.enum(COHERENCE_FIELDS), text: z.string(), supported_by: z.array(z.string()) });
export type Claim = z.infer<typeof Claim>;
const Result = z.object({
  story_id: z.string().regex(STORY_ID),
  headline: z.string(),
  article_ids: z.array(z.string()),
  pass: z.boolean(),
  reason: z.string(),
  failed_fields: z.array(z.enum(COHERENCE_FIELDS)).optional(),
  failure_kinds: z.record(z.string(), z.enum(FAILURE_KINDS)).optional(),
  claims: z.array(Claim).optional(),
});
export const CoherenceReportSchema = z.object({ results: z.array(Result) });
export type CoherenceReport = z.infer<typeof CoherenceReportSchema>;
export type CoherenceResult = CoherenceReport["results"][number];
export function coherenceReportJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(CoherenceReportSchema, { target: "draft-07" });
}

export function unbackedFails(report: CoherenceReport, toolCalls: { name: string; target: string }[]): number {
  const pats = toolCalls
    .filter((t) => t.name === "Grep" && t.target.trim().length >= 4)
    .map((t) => t.target.trim().toLowerCase());
  return report.results.filter((r) => !r.pass && !pats.some((p) => r.reason.toLowerCase().includes(p))).length;
}

export function unmatched(report: CoherenceReport, draft: Draft): string[] {
  const stories = [...draft.must_know, ...draft.should_know];
  const known = new Set(stories.map((s) => s.story_id));
  const answered = new Set(report.results.map((r) => r.story_id));
  return [
    ...stories.filter((s) => !answered.has(s.story_id)).map((s) => `${s.story_id} has no result: ${s.headline}`),
    ...report.results.filter((r) => !known.has(r.story_id)).map((r) => `a result names unknown ${r.story_id}`),
  ];
}
