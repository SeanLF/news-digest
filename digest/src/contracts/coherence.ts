import { z } from "zod";
import type { Draft } from "./draft.ts";
import { itemIds, normHeadline, resultMatches } from "./match.ts";
export const COHERENCE_FIELDS = ["headline", "summary", "why_it_matters"] as const;
export const FAILURE_KINDS = ["contradicted", "unsupported"] as const;
export const Claim = z.object({ field: z.enum(COHERENCE_FIELDS), text: z.string(), supported_by: z.array(z.string()) });
export type Claim = z.infer<typeof Claim>;
const Result = z.object({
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
export function coherenceReportJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(CoherenceReportSchema, { target: "draft-07" });
}

export function unbackedFails(report: CoherenceReport, toolCalls: { name: string; target: string }[]): number {
  const pats = toolCalls
    .filter((t) => t.name === "Grep" && t.target.trim().length >= 4)
    .map((t) => t.target.trim().toLowerCase());
  return report.results.filter((r) => !r.pass && !pats.some((p) => r.reason.toLowerCase().includes(p))).length;
}

export function uncovered(report: CoherenceReport, draft: Draft): string[] {
  return [...draft.must_know, ...draft.should_know]
    .filter((s) => !report.results.some((r) => resultMatches(r, itemIds(s.sources), normHeadline(s.headline))))
    .map((s) => s.headline);
}
