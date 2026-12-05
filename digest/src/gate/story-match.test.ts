import { describe, expect, it } from "vitest";
import { itemIds, normHeadline, resultMatches, sameStory, tagStoredOutputs, withStoryIds } from "./story-match.ts";

describe("coherence matching", () => {
  it("normalises quotes, dashes, spacing, trailing punctuation and case", () => {
    expect(normHeadline("  Iran’s “deal” — agreed.  ")).toBe(normHeadline('iran\'s "deal" - AGREED'));
  });
  it("matches by the cited id set first, then by headline", () => {
    const ids = itemIds([{ article_id: "A1" }, { article_id: "A2" }]);
    expect(resultMatches({ article_ids: ["A2", "A1"], headline: "x" }, ids, "y")).toBe(true);
    expect(resultMatches({ article_ids: ["A1"], headline: "y" }, ids, "y")).toBe(true);
    expect(resultMatches({ article_ids: ["A1"], headline: "z" }, ids, "y")).toBe(false);
    expect(resultMatches({ article_ids: ["A1", "A2", "A1"], headline: "z" }, ids, "y")).toBe(true);
  });
  it("folds ß and final sigma as casefold does", () => {
    expect(normHeadline("Straße ΟΔΟΣ")).toBe(normHeadline("STRASSE οδοσ"));
  });
});

describe("stored outputs from before story ids", () => {
  const story = { headline: "Vote", sources: [{ article_id: "A1" }] };
  it("match by story id when both sides carry one, and by articles or headline when either does not", () => {
    expect(sameStory({ story_id: "S2", article_ids: ["A1"] }, { ...story, story_id: "S1" })).toBe(false);
    expect(sameStory({ story_id: "S1", article_ids: ["A9"] }, { ...story, story_id: "S1" })).toBe(true);
    expect(sameStory({ article_ids: ["A1"] }, { ...story, story_id: "S1" })).toBe(true);
    expect(sameStory({ story_id: "S5", article_ids: ["A1"] }, story)).toBe(true);
  });
  it("a fixture draft gets ids S1.. in reading order, must_know first, keeping any it already has", () => {
    const d = withStoryIds({ must_know: [story, story], should_know: [story], preheader: "" });
    expect([...d.must_know, ...d.should_know].map((s) => (s as unknown as { story_id?: string }).story_id)).toEqual([
      "S1",
      "S2",
      "S3",
    ]);
    expect(withStoryIds({ must_know: [{ ...story, story_id: "S7" }] }).must_know[0]).toMatchObject({ story_id: "S7" });
  });
  it("tags a stored report and resolution with the draft's story ids, by articles or headline, and drops a result no story owns", () => {
    const stories = [
      { story_id: "S1", headline: "Vote", sources: [{ article_id: "A1" }] },
      { story_id: "S2", headline: "Yen", sources: [{ article_id: "A2" }, { article_id: "A3" }] },
    ];
    const { report, resolution } = tagStoredOutputs(
      stories,
      {
        results: [
          { headline: "Yen", article_ids: ["A9"], pass: true },
          { headline: "Vote", article_ids: ["A1"], pass: false },
          { headline: "Gone", article_ids: ["A8"], pass: true },
        ],
      },
      { results: [{ article_ids: ["A3", "A2"], status: "repaired" }] },
    );
    expect(report.results.map((r) => [r["story_id"], r["headline"]])).toEqual([
      ["S2", "Yen"],
      ["S1", "Vote"],
    ]);
    expect(resolution.results).toEqual([{ story_id: "S2", article_ids: ["A3", "A2"], status: "repaired" }]);
  });
});
