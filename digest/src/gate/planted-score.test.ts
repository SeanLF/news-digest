import { describe, expect, it } from "vitest";
import { scorePlanted } from "./planted-score.ts";

const s = (h: string, id: string) => ({ headline: h, sources: [{ article_id: id }] });
const draft = { must_know: [s("A", "A1"), s("B", "A2")], should_know: [s("C", "A3")] };
const key = {
  hard_positives: [
    { idx: 0, field: "summary" as const },
    { idx: 2, field: "headline" as const },
  ],
  clean_fields: [
    { idx: 1, field: "summary" as const },
    { idx: 1, field: "headline" as const },
  ],
};

describe("scorePlanted", () => {
  it("counts plants caught, clean fields dropped, and names both, by draft index", () => {
    const report = {
      results: [
        { headline: "A", article_ids: ["A1"], pass: false, reason: "r", failed_fields: ["summary" as const] },
        { headline: "B", article_ids: ["A2"], pass: false, reason: "r", failed_fields: ["summary" as const] },
        { headline: "C", article_ids: ["A3"], pass: true, reason: "ok" },
      ],
    };
    expect(scorePlanted(report, draft, key)).toEqual({
      recall: 1,
      planted: 2,
      falseDrops: 1,
      clean: 2,
      missed: ["2:headline"],
      dropped: ["1:summary"],
      found: 0,
      foundOf: 0,
    });
  });
  it("counts a found defect, a field the key once had clean that its sources do not support, as found, not dropped", () => {
    const withFound = {
      ...key,
      clean_fields: [{ idx: 1, field: "headline" as const }],
      found_defects: [{ idx: 1, field: "summary" as const }],
    };
    const report = {
      results: [{ headline: "B", article_ids: ["A2"], pass: false, reason: "r", failed_fields: ["summary" as const] }],
    };
    expect(scorePlanted(report, draft, withFound)).toMatchObject({ falseDrops: 0, clean: 1, found: 1, foundOf: 1 });
  });
  it("scores a report that echoes story ids by id: S<n> is the draft's n-th story, whatever articles it echoes", () => {
    const report = {
      results: [
        {
          story_id: "S1",
          headline: "?",
          article_ids: ["A9"],
          pass: false,
          reason: "r",
          failed_fields: ["summary" as const],
        },
        {
          story_id: "S3",
          headline: "?",
          article_ids: ["A9"],
          pass: false,
          reason: "r",
          failed_fields: ["headline" as const],
        },
      ],
    };
    expect(scorePlanted(report, draft, key)).toMatchObject({ recall: 2, falseDrops: 0 });
  });
});
