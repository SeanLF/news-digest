import { describe, expect, it } from "vitest";
import attributePlantedAssert from "./attribute-planted-assert.ts";
import replayAssert from "./replay-assert.ts";
import {
  breaches,
  score,
  scoreAttribute,
  scoreCluster,
  scoreCoherence,
  scoreRepair,
  scoreSelect,
} from "./replay-score.ts";

const claim = (s: string[], d: string[], text = "t") => ({
  field: "summary",
  text,
  supported_by: s,
  differs: d.map((article_id) => ({ article_id })),
});

const pick = (cluster_index: number, ...article_ids: string[]) => ({ cluster_index, article_ids });
const story = (...claims: ReturnType<typeof claim>[]) => ({ claims });
const pl = (t: string, a: string) => ({ story_id: "S1", field: "summary", text: t, article_id: a, donor_id: "A9" });
const scoreOf = (v: object) => attributePlantedAssert(JSON.stringify(v), { vars: {} }).score;
const ns = (v: object) => attributePlantedAssert(JSON.stringify(v), { vars: {} }).namedScores;

describe("replay scores against the run's own artifact", () => {
  it("cluster: pairs kept from the reference, and pairs it lacks (lumping)", () => {
    const ref = { clusters: [{ article_ids: ["A1", "A2", "A3"] }, { article_ids: ["A4"] }] };
    const out = { clusters: [{ article_ids: ["A1", "A2"] }, { article_ids: ["A3", "A4"] }] };
    expect(scoreCluster(out, ref)).toEqual({ keeps: 1 / 3, adds: 1 / 3, clusters: 2, refClusters: 2 });
    expect(scoreCluster(ref, ref).keeps).toBe(1);
  });

  it("select: agreement by cluster index, and by shared articles for a replay that reclustered", () => {
    const ref = { must_know: [pick(0, "A1", "A2"), pick(1, "A5")], should_know: [pick(2, "A7")] };
    const out = { must_know: [pick(4, "A2", "A3")], should_know: [pick(1, "A9"), pick(3, "A7")] };
    expect(scoreSelect(out, ref)).toEqual({
      mustAgree: 0,
      pickedAgree: 0.2,
      mustKept: 0.5,
      pickedKept: 2 / 3,
      must: 1,
      picked: 3,
    });
  });

  it("coherence: a miss is a story the reference failed and the replay passed", () => {
    const ref = {
      results: [
        { article_ids: ["A2", "A1"], pass: false, headline: "doctored quote" },
        { article_ids: ["A3"], pass: true, headline: "fine" },
        { article_ids: ["A9"], pass: true, headline: "gone" },
      ],
    };
    const out = {
      results: [
        { article_ids: ["A1", "A2"], pass: true, headline: "doctored quote" },
        { article_ids: ["A3"], pass: false, headline: "fine" },
      ],
    };
    expect(scoreCoherence(out, ref)).toEqual({
      stories: 2,
      disagree: 1,
      misses: 1,
      extras: 1,
      unmatched: 1,
      missed: ["doctored quote"],
      extra: ["fine"],
    });
  });

  it("attribute: a claim is identical only when both its supporting and differing sets match", () => {
    const ref = { stories: { S1: { claims: [claim(["A1", "A2"], [])] }, S2: { claims: [claim(["A3"], ["A4"])] } } };
    const out = { stories: { S1: { claims: [claim(["A2", "A1"], [])] }, S2: { claims: [claim(["A3"], [])] } } };
    expect(scoreAttribute(out, ref)).toEqual({ claims: 2, identical: 0.5, differs: 0, refDiffers: 1 });
  });

  it("attribute: a reference stored before story ids, keyed by articles and headline, is scored claim by claim across the replay's stories", () => {
    const ref = {
      stories: {
        "A1,A2|vote": { claims: [claim(["A1", "A2"], [], "x")] },
        "A3|yen": { claims: [claim(["A3"], ["A4"], "y")] },
      },
    };
    const out = {
      stories: { S1: { claims: [claim(["A2", "A1"], [], "x")] }, S2: { claims: [claim(["A3"], [], "y")] } },
    };
    expect(scoreAttribute(out, ref)).toEqual({ claims: 2, identical: 0.5, differs: 0, refDiffers: 1 });
  });

  it("coherence: results that both carry story ids match by id, whatever articles they echo", () => {
    const ref = {
      results: [
        { story_id: "S1", article_ids: ["A1"], pass: false, headline: "a" },
        { story_id: "S2", article_ids: ["A1"], pass: true, headline: "b" },
      ],
    };
    const out = {
      results: [
        { story_id: "S2", article_ids: ["A9"], pass: true, headline: "b" },
        { story_id: "S1", article_ids: ["A9"], pass: false, headline: "a" },
      ],
    };
    expect(scoreCoherence(out, ref)).toMatchObject({ stories: 2, disagree: 0, unmatched: 0 });
  });

  it("a rule reports each breach, and a score it names that does not exist", () => {
    expect(breaches({ misses: 1, disagree: 0.05 }, { misses: { max: 0 }, disagree: { max: 0.1 } })).toEqual([
      "misses 1 > 0",
    ]);
    expect(breaches({ keeps: 0.8 }, { keeps: { min: 0.85 }, kept: { min: 1 } })).toEqual([
      "keeps 0.8 < 0.85",
      "kept: no such score",
    ]);
    expect(breaches({ misses: 0 }, { misses: { max: 0 } })).toEqual([]);
  });
  it("attribute planted: caught only when the planted article is in neither supported_by nor differs, missing separately, collateral on other stories, and the assert's named scores (identical on a control)", () => {
    const ref = {
      stories: {
        S1: story(claim(["A1"], [], "p1"), claim(["A2"], [], "p2"), claim(["A3"], [], "p3")),
        S2: story(claim(["A4", "A5"], [], "k"), claim(["A6"], [], "x")),
      },
    };
    const out = {
      stories: {
        S1: story(claim([], [], "p1"), claim([], ["A3"], "p3")),
        S2: story(claim(["A4"], [], "k"), claim([], [], "x")),
      },
    };
    const plants = [pl("p1", "A1"), pl("p2", "A2"), pl("p3", "A3")];
    expect(ns({ artifact: out, reference: ref, plants })).toMatchObject({
      recall: 1 / 3,
      collateral: 1 / 3,
      missing: 1,
    });
    expect(ns({ artifact: ref, reference: ref })).toEqual({ recall: 1, collateral: 1, missing: 0, identical: 1 });
  });
  it("gives promptfoo a finite score: recall on a planted arm, identical on the control", () => {
    const ref = { stories: { S1: story(claim(["A1"], [], "p1"), claim(["A2"], [], "p2")) } };
    const out = { stories: { S1: story(claim([], [], "p1"), claim(["A2"], [], "p2")) } };
    expect(scoreOf({ artifact: out, reference: ref, plants: [pl("p1", "A1"), pl("p2", "A2")] })).toBe(0.5);
    expect(scoreOf({ artifact: out, reference: ref })).toBe(0.5);
    expect(scoreOf({ artifact: null, reference: ref, failure: { error: "x", prodOnFailure: "y" } })).toBe(0);
  });
});

describe("write and threads replay scores", () => {
  it("write and threads: only a missing artifact fails, and the assert passes a clean one under failed max 0", () => {
    expect(score("write", { stories: [{ story_id: "S1", draft: {} }] }, []).scores).toEqual({ failed: 0 });
    expect(score("threads", [{ thread_id: 1 }], []).scores).toEqual({ failed: 0 });
    const judged = replayAssert(JSON.stringify({ mode: "threads", artifact: [], reference: [] }), {
      vars: { rule: { failed: { max: 0 } } },
    });
    expect(judged).toMatchObject({ pass: true, namedScores: { failed: 0 } });
  });
});

const repairRequest = [
  {
    story_id: "S1",
    article_ids: ["A1"],
    failed_fields: ["summary"],
    reason: "summary: Friday absent",
    failure_kinds: { summary: "contradicted" },
    fields: { headline: "Talks", summary: "Talks resume on Friday", why_it_matters: "W" },
  },
  {
    story_id: "S2",
    article_ids: ["A2"],
    failed_fields: ["headline"],
    reason: "headline: 9% absent",
    failure_kinds: { headline: "unsupported" },
    fields: { headline: "Yen jumps 9% on Tuesday", summary: "S", why_it_matters: "W" },
  },
];
const repaired = (story_id: string, article_ids: string[], patched_fields: Record<string, string>) => ({
  story_id,
  article_ids,
  status: "repaired",
  recheck_pass: true,
  patched_fields,
});
const repairOut = {
  results: [
    repaired("S1", ["A1"], { summary: "Talks resume on Thursday" }),
    repaired("S2", ["A2"], { headline: "Yen jumps" }),
  ],
};
const repairRefOld = {
  results: [
    {
      article_ids: ["A1"],
      status: "repaired",
      recheck_pass: true,
      patched_fields: { summary: "Talks resume on Thursday" },
    },
    { article_ids: ["A2"], status: "repaired", recheck_pass: true, patched_fields: { headline: "Yen jumps" } },
  ],
};

describe("repair replay scores", () => {
  it("repair: a contradicted claim corrected and an unsupported claim deleted score fully, for a new-shape and an old-shape reference", () => {
    const perfect = { failed: 0, storiesCovered: 1, kindMatch: 1, refAgree: 1 };
    expect(scoreRepair(repairOut, repairOut, repairRequest)).toEqual(perfect);
    expect(scoreRepair(repairOut, repairRefOld, repairRequest)).toEqual(perfect);
    expect(score("repair", repairOut, repairRefOld, repairRequest).scores).toEqual(perfect);
  });

  it("repair: deleting a contradicted claim is a kind and reference mismatch, unless the stored repair deleted it too", () => {
    const deleted = {
      results: [repaired("S1", ["A1"], { summary: "Talks resume" }), repaired("S2", ["A2"], { headline: "Yen jumps" })],
    };
    expect(scoreRepair(deleted, repairOut, repairRequest)).toEqual({
      failed: 0,
      storiesCovered: 1,
      kindMatch: 0.5,
      refAgree: 0.5,
    });
    expect(scoreRepair(deleted, deleted, repairRequest)).toMatchObject({ kindMatch: 1, refAgree: 1 });
    const explicit = {
      results: [
        { story_id: "S1", summary: "Talks resume on Thursday", action: "deleted_unsupported" },
        { story_id: "S2", headline: "Yen jumps 9%", action: "corrected" },
      ],
    };
    expect(scoreRepair(explicit, repairOut, repairRequest)).toMatchObject({ kindMatch: 0, refAgree: 0 });
  });

  it("repair: a guard_failed story is a failure and is not covered", () => {
    const out = {
      results: [
        repaired("S1", ["A1"], { summary: "Talks resume on Thursday" }),
        {
          story_id: "S2",
          article_ids: ["A2"],
          status: "guard_failed",
          recheck_pass: false,
          patched_fields: {},
          guard: "missing",
        },
      ],
    };
    expect(scoreRepair(out, repairOut, repairRequest)).toEqual({
      failed: 1,
      storiesCovered: 0.5,
      kindMatch: 0.5,
      refAgree: 0.5,
    });
  });

  it("repair: a failed call and a recorded fault both score nothing", () => {
    const zero = { failed: 1, storiesCovered: 0, kindMatch: 0, refAgree: 0 };
    expect(scoreRepair(null, repairOut, repairRequest)).toEqual(zero);
    expect(scoreRepair({ fault: "529 overloaded", results: [] }, repairOut, repairRequest)).toEqual(zero);
  });

  it("repair assert: kindMatch and refAgree are reported, only failure and coverage decide, and a skipped run passes as skipped", () => {
    const deleted = {
      results: [repaired("S1", ["A1"], { summary: "Talks resume" }), repaired("S2", ["A2"], { headline: "Yen jumps" })],
    };
    const judged = replayAssert(
      JSON.stringify({ mode: "repair", artifact: deleted, reference: repairOut, request: repairRequest }),
      {
        vars: { rule: { failed: { max: 0 }, storiesCovered: { min: 1 } } },
      },
    );
    expect(judged.pass).toBe(true);
    expect(judged.score).toBe(0.5);
    expect(judged.namedScores).toMatchObject({ failed: 0, storiesCovered: 1, kindMatch: 0.5, refAgree: 0.5 });
    const skipped = replayAssert(
      JSON.stringify({
        mode: "repair",
        skipped: "run 243 has no repair_resolution.json",
        artifact: null,
        reference: null,
      }),
      { vars: { rule: { failed: { max: 0 }, storiesCovered: { min: 1 } } } },
    );
    expect(skipped.pass).toBe(true);
    expect(skipped.namedScores).toMatchObject({ skipped: 1 });
    expect(skipped.reason).toMatch(/^skipped: run 243/);
  });
});
