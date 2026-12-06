import { z } from "zod";
import type { StoryId, StoryPlan } from "./plan.ts";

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
export type WrittenStory = z.infer<typeof DraftStorySchema>;
export type DraftStory = { story_id: StoryId } & WrittenStory;
export type Draft = { must_know: DraftStory[]; should_know: DraftStory[]; preheader: string };

export function checkBranch(
  draft: z.infer<typeof BranchDraftSchema>,
  plan: StoryPlan,
): { story?: WrittenStory; problems: string[]; set_aside?: number } {
  const stories = [...(draft.must_know ?? []), ...(draft.should_know ?? [])];
  if (stories.length === 0) return { problems: ["expected a story, found none"] };
  const chosen = new Set(plan.storyIds);
  const overlap = (s: WrittenStory) => s.sources.filter((x) => chosen.has(x.article_id)).length;
  const best = stories.reduce((a, b) => (overlap(b) > overlap(a) ? b : a));
  const story = { ...best };
  const problems: string[] = [];
  for (const f of ["headline", "summary"] as const) if (!story[f].trim()) problems.push(`missing ${f}`);
  if (plan.tier === "must_know" && !story.why_it_matters?.trim()) problems.push("missing why_it_matters");
  if (story.sources.length === 0) problems.push("no sources");
  const allowed = new Set(plan.contextIds);
  const stray = story.sources.map((s) => s.article_id).filter((a) => !allowed.has(a));
  if (stray.length) problems.push(`cites ids outside its evidence: ${stray.slice(0, 5).join(",")}`);
  if (plan.tier === "should_know") delete story.why_it_matters;
  if (story.reporting_varies) {
    const cited = new Set(story.sources.map((s) => s.article_id));
    const kept = story.reporting_varies.filter((e) => e.article_id !== undefined && cited.has(e.article_id));
    if (kept.length) story.reporting_varies = kept;
    else delete story.reporting_varies;
  }
  return { story, problems, ...(stories.length > 1 ? { set_aside: stories.length - 1 } : {}) };
}
