import { z } from "zod";

const DraftStorySchema = z.object({
  headline: z.string(),
  summary: z.string(),
  why_it_matters: z.string().optional(),
  sources: z.array(z.object({ article_id: z.string() })),
  reporting_varies: z
    .array(z.object({ source: z.string(), angle: z.string(), bias: z.string(), article_id: z.string().optional() }))
    .optional(),
});
export const BranchDraftSchema = z.object({
  must_know: z.array(DraftStorySchema).optional(),
  should_know: z.array(DraftStorySchema).optional(),
});
export type DraftStory = z.infer<typeof DraftStorySchema>;
export type Draft = { must_know: DraftStory[]; should_know: DraftStory[]; preheader: string };
