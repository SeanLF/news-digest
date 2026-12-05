export interface StoryPlan {
  index: number;
  tier: "must_know" | "should_know";
  storyIds: string[];
  contextIds: string[];
  clusterIndex?: number;
}

export type StoryId = string;
export const STORY_ID = /^S\d+$/;
export const storyIdOf = (plan: Pick<StoryPlan, "index">): StoryId => `S${plan.index + 1}`;
