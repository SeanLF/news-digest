import { z } from "zod";
import type { Claim, CoherenceReport } from "./coherence.ts";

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
