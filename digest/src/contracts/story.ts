import { ANGLE_FIELD, failsStory, storyFieldFailures, type Claim, type CoherenceResult } from "./coherence.ts";
import type { Draft, DraftStory } from "./draft.ts";
import { leaksInternalId } from "./leaks.ts";
import type { StoryId } from "./plan.ts";
import { FIELDS, type Resolution } from "./repair.ts";

type Tier = "must_know" | "should_know";
interface Held {
  story_id: StoryId;
  tier: Tier;
  story: DraftStory;
}
export type StoryState =
  | ({ state: "drafted" } & Held)
  | ({ state: "checked"; checked: Claim[]; blanked: boolean } & Held)
  | ({ state: "repaired"; checked: Claim[]; rechecked: Claim[] } & Held)
  | ({ state: "dropped"; checked: Claim[] } & Held);

const validPatch = (p: Record<string, unknown>) =>
  Object.keys(p).length > 0 &&
  Object.entries(p).every(
    ([f, v]) =>
      (FIELDS as readonly string[]).includes(f) && typeof v === "string" && v.trim() !== "" && !leaksInternalId(v),
  );

export function storyStates(draft: Draft, results: CoherenceResult[], resolutions: Resolution[]): StoryState[] {
  const confirmed = new Map(
    resolutions
      .filter((r) => r.status === "repaired" && r.recheck_pass && validPatch(r.patched_fields))
      .map((r) => [r.story_id, r]),
  );
  return (["must_know", "should_know"] as const).flatMap((tier) =>
    draft[tier].map((story): StoryState => {
      const held = { story_id: story.story_id, tier, story };
      const mine = results.filter((r) => r.story_id === story.story_id);
      if (!mine.length) return { state: "drafted", ...held };
      const checked = mine.flatMap((r) => r.claims ?? []).filter((c) => c.field !== ANGLE_FIELD);
      const fails = mine.filter(failsStory);
      if (!fails.length) return { state: "checked", ...held, checked, blanked: false };
      const flagged = new Set<string>(fails.flatMap(storyFieldFailures));
      const repairable = fails.every((h) => storyFieldFailures(h).length > 0);
      const fix = confirmed.get(story.story_id);
      const patch = fix?.patched_fields ?? {};
      if (
        fix &&
        repairable &&
        Object.keys(patch).length === flagged.size &&
        Object.keys(patch).every((f) => flagged.has(f))
      )
        return { state: "repaired", ...held, story: { ...story, ...patch }, checked, rechecked: fix.claims ?? [] };
      if (fails.every((h) => storyFieldFailures(h).join() === "why_it_matters"))
        return tier === "must_know"
          ? { state: "checked", ...held, story: { ...story, why_it_matters: "" }, checked, blanked: true }
          : { state: "checked", ...held, checked, blanked: false };
      return { state: "dropped", ...held, checked };
    }),
  );
}
