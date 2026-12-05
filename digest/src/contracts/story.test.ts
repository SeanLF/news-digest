import { describe, expect, it } from "vitest";
import type { CoherenceResult } from "./coherence.ts";
import type { Draft, DraftStory } from "./draft.ts";
import type { Resolution } from "./repair.ts";
import { storyStates } from "./story.ts";

const story = (story_id: string, headline: string): DraftStory => ({
  story_id,
  headline,
  summary: "S",
  why_it_matters: "W",
  sources: [{ article_id: "A1" }, { article_id: "A2" }],
});
const result = (story_id: string, pass: boolean, failed?: CoherenceResult["failed_fields"]): CoherenceResult => ({
  story_id,
  headline: "Vote",
  article_ids: ["A1", "A2"],
  pass,
  reason: pass ? "ok" : "summary: x",
  ...(failed ? { failed_fields: failed } : {}),
});
const draft = (must: DraftStory[], should: DraftStory[] = []): Draft => ({
  must_know: must,
  should_know: should,
  preheader: "",
});

describe("storyStates", () => {
  it("tells apart two stories that share an article set and a headline, by story id", () => {
    const states = storyStates(
      draft([story("S1", "Vote"), story("S2", "Vote")]),
      [result("S1", true), result("S2", false, ["summary"])],
      [],
    );
    expect(states.map((s) => [s.story_id, s.state])).toEqual([
      ["S1", "checked"],
      ["S2", "dropped"],
    ]);
  });
  it("a story with no result stays drafted; a result for an unknown id touches no story", () => {
    expect(storyStates(draft([story("S1", "Vote")]), [result("S9", false, ["summary"])], [])[0]?.state).toBe("drafted");
  });
  it("applies a confirmed repair to its own story id only, and carries the recheck's claims", () => {
    const fixed: Resolution = {
      story_id: "S2",
      article_ids: ["A1", "A2"],
      status: "repaired",
      recheck_pass: true,
      patched_fields: { summary: "Fixed." },
      claims: [{ field: "summary", text: "fix", supported_by: ["A1"] }],
    };
    const [one, two] = storyStates(
      draft([story("S1", "Vote"), story("S2", "Vote")]),
      [result("S1", false, ["summary"]), result("S2", false, ["summary"])],
      [fixed],
    );
    expect(one?.state).toBe("dropped");
    expect(two).toMatchObject({ state: "repaired", story: { summary: "Fixed." }, rechecked: fixed.claims });
  });
  it("an angle failure alone leaves the story checked, and keeps angle claims out of its checked claims", () => {
    const angleOnly: CoherenceResult = {
      ...result("S1", false, ["reporting_varies"]),
      failed_angles: ["A2"],
      claims: [
        { field: "summary", text: "the vote", supported_by: ["A1"] },
        { field: "reporting_varies", text: "the split", supported_by: [] },
      ],
    };
    const [one] = storyStates(draft([story("S1", "Vote")]), [angleOnly], []);
    expect(one).toMatchObject({ state: "checked", blanked: false, checked: [{ field: "summary" }] });
  });
  it("an angle failure beside a why_it_matters failure still only blanks why_it_matters", () => {
    const both: CoherenceResult = {
      ...result("S1", false, ["why_it_matters", "reporting_varies"]),
      failed_angles: ["A2"],
    };
    expect(storyStates(draft([story("S1", "Vote")]), [both], [])[0]).toMatchObject({ state: "checked", blanked: true });
  });
  it("a confirmed summary repair applies when the same result also failed an angle", () => {
    const fixed: Resolution = {
      story_id: "S1",
      article_ids: ["A1", "A2"],
      status: "repaired",
      recheck_pass: true,
      patched_fields: { summary: "Fixed." },
    };
    const both: CoherenceResult = { ...result("S1", false, ["summary", "reporting_varies"]), failed_angles: ["A2"] };
    expect(storyStates(draft([story("S1", "Vote")]), [both], [fixed])[0]?.state).toBe("repaired");
  });
  it("blanks why_it_matters on a must_know story whose only failure is there; a brief is left as it is", () => {
    const why = [result("S1", false, ["why_it_matters"]), result("S2", false, ["why_it_matters"])];
    const [must, brief] = storyStates(draft([story("S1", "A")], [story("S2", "B")]), why, []);
    expect(must).toMatchObject({ state: "checked", blanked: true, story: { why_it_matters: "" } });
    expect(brief).toMatchObject({ state: "checked", blanked: false, story: { why_it_matters: "W" } });
  });
});
