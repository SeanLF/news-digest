import { describe, expect, it } from "vitest";
import { CoherenceReportSchema, coherenceReportJsonSchema, failedAngles, failsStory } from "./coherence.ts";

describe("coherence contract", () => {
  it("accepts a pass and a fail entry", () => {
    const r = CoherenceReportSchema.safeParse({
      results: [
        { story_id: "S1", headline: "H1", article_ids: ["A1"], pass: true, reason: "ok" },
        {
          story_id: "S2",
          headline: "H2",
          article_ids: ["A5"],
          pass: false,
          reason: "summary: x",
          failed_fields: ["summary"],
          failure_kinds: { summary: "contradicted" },
        },
      ],
    });
    expect(r.success).toBe(true);
  });
  it("rejects an unknown field name and an unknown kind", () => {
    expect(
      CoherenceReportSchema.safeParse({
        results: [
          { story_id: "S1", headline: "H", article_ids: [], pass: false, reason: "r", failed_fields: ["title"] },
        ],
      }).success,
    ).toBe(false);
    expect(
      CoherenceReportSchema.safeParse({
        results: [
          {
            story_id: "S1",
            headline: "H",
            article_ids: [],
            pass: false,
            reason: "r",
            failure_kinds: { summary: "fabricated" },
          },
        ],
      }).success,
    ).toBe(false);
  });
  it("a failed reporting_varies names its angles by article id, and angle claims carry that field", () => {
    const angle = {
      story_id: "S1",
      headline: "H",
      article_ids: ["A1", "A7"],
      pass: false,
      reason: "reporting_varies: A7 says the opposite",
      failed_fields: ["reporting_varies"],
      failure_kinds: { reporting_varies: "contradicted" },
      claims: [{ field: "reporting_varies", text: "the split of the dead", supported_by: [] }],
    };
    expect(CoherenceReportSchema.safeParse({ results: [angle] }).success).toBe(false);
    expect(CoherenceReportSchema.safeParse({ results: [{ ...angle, failed_angles: [] }] }).success).toBe(false);
    const ok = CoherenceReportSchema.parse({ results: [{ ...angle, failed_angles: ["A7"] }] }).results;
    expect(failedAngles(ok, "S1")).toEqual(new Set(["A7"]));
    expect(failedAngles(ok, "S2")).toEqual(new Set());
  });
  it("a story fails on its own fields; an angle failure alone does not fail it", () => {
    const base = { story_id: "S1", headline: "H", article_ids: ["A1"], reason: "r" };
    expect(failsStory({ ...base, pass: false, failed_fields: ["reporting_varies"], failed_angles: ["A1"] })).toBe(
      false,
    );
    expect(
      failsStory({ ...base, pass: false, failed_fields: ["summary", "reporting_varies"], failed_angles: ["A1"] }),
    ).toBe(true);
    expect(failsStory({ ...base, pass: false })).toBe(true);
    expect(failsStory({ ...base, pass: true })).toBe(false);
  });
  it("a result must echo a story id of the form S<n>", () => {
    const r = { headline: "H", article_ids: ["A1"], pass: true, reason: "ok" };
    expect(CoherenceReportSchema.safeParse({ results: [r] }).success).toBe(false);
    expect(CoherenceReportSchema.safeParse({ results: [{ ...r, story_id: "A1" }] }).success).toBe(false);
    expect(CoherenceReportSchema.safeParse({ results: [{ ...r, story_id: "S12" }] }).success).toBe(true);
    const item = (coherenceReportJsonSchema() as { properties: { results: { items: Record<string, unknown> } } })
      .properties.results.items as { required: string[]; properties: { story_id: { pattern: string } } };
    expect(item.required).toContain("story_id");
    expect(item.properties.story_id.pattern).toBe("^S\\d+$");
  });
  it("the JSON schema constrains shape, never count, and targets draft-07", () => {
    const schema = coherenceReportJsonSchema();
    const json = JSON.stringify(schema);
    for (const key of ["minItems", "maxItems", "minLength", "maxLength"]) expect(json).not.toContain(key);
    expect(schema["$schema"]).toBe("http://json-schema.org/draft-07/schema#");
  });
});
