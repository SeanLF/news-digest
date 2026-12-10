import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCalibrationPairs,
  plantRendered,
  plantStructured,
  plantText,
  renderPlanted,
  splitSentences,
  type CalibrationPair,
} from "./calibrate.ts";
import type { Pair } from "./model.ts";
import { renderOutput } from "./pairs.ts";

const SUMMARY = "Alpha summary here. Canada announced 12 ships in 2024. Trade rose sharply.";

const repairStructured = {
  input: JSON.stringify([
    {
      story_id: "S1",
      article_ids: ["A1"],
      failed_fields: ["summary"],
      reason: "summary: unsupported time window",
      fields: { headline: "Old headline", summary: "Old summary text.", why_it_matters: "" },
    },
  ]),
  results: [{ story_id: "S1", action: "corrected", summary: SUMMARY }],
};

const writeStructured = {
  must_know: [
    {
      story_id: "S1",
      headline: "Talks resume",
      summary: SUMMARY,
      why_it_matters: "A deal would reopen shipping.",
      sources: [{ article_id: "A1" }],
    },
  ],
  should_know: [],
};

const attributeStructured = {
  input: JSON.stringify([
    { key: "S1", headline: "Alpha story", ids: ["A1"], claims: [{ field: "summary", text: "input claim", supported_by: ["A1"] }] },
  ]),
  stories: {
    S1: {
      complete: true,
      claims: [{ field: "summary", text: SUMMARY, supported_by: ["A1"], differs: [] }],
    },
  },
};

const coherenceStructured = {
  results: [
    {
      story_id: "S1",
      headline: "Alpha",
      pass: true,
      reason: "ok",
      claims: [{ field: "summary", text: SUMMARY, supported_by: ["A1"] }],
    },
  ],
};

const threadsStructured = {
  whats_new: [
    { fact: "Alpha summary here.", sources: ["A1"] },
    { fact: SUMMARY, sources: ["A1", "A2"] },
    { fact: "Trade rose sharply.", sources: ["A2"] },
  ],
  resolved: [{ question: "When will talks resume?", how: "Geneva meeting set for Monday." }],
  new_questions: ["Will the ceasefire hold?"],
  still_open: [],
};

const writeNewStructured = {
  stories: [
    {
      story_id: "S1",
      draft: {
        plan: { storyIds: ["A1"], clusterIndex: 0, tier: "must_know" },
        story: {
          story_id: "S1",
          headline: "Talks resume",
          summary: SUMMARY,
          why_it_matters: "A deal would reopen shipping.",
          sources: [{ article_id: "A1" }],
        },
      },
    },
  ],
};

const selectStructured = {
  must_know: [
    { cluster_index: 0, article_ids: ["A1", "A2", "A3"] },
    { cluster_index: 1, article_ids: ["A4"] },
  ],
  should_know: [{ cluster_index: 2, article_ids: ["A5"] }],
  not_covered_blurb: "We held back a minor story.",
};

const clusterStructured = {
  clusters: [
    { story: "Alpha story", article_ids: ["A1", "A2", "A3"] },
    { story: "Beta story", article_ids: ["A4"] },
    { story: "Gamma story", article_ids: ["A5", "A6"] },
  ],
};

describe("splitSentences", () => {
  it("splits on sentence punctuation and keeps initialisms and decimals together", () => {
    assert.deepEqual(splitSentences("The U.S. reliance grew. Canada's exports rose 11%."), [
      "The U.S. reliance grew.",
      "Canada's exports rose 11%.",
    ]);
    assert.deepEqual(splitSentences("Exports fell 4.5% last year. Trade then recovered."), [
      "Exports fell 4.5% last year.",
      "Trade then recovered.",
    ]);
    assert.deepEqual(splitSentences("One fragment headline"), ["One fragment headline"]);
    assert.deepEqual(splitSentences(""), []);
  });
});

describe("plantText", () => {
  it("appends a sentence whose number appears in neither the text nor the avoided context", () => {
    const avoid = "Sources\nA1 mentioned 4,718 and 4718 in passing.";
    const planted = plantText("Trade rose.", "unsupported_claim", { seed: "seed-1", avoid });
    assert.ok(planted);
    assert.ok(planted.startsWith("Trade rose. "));
    const added = planted.slice("Trade rose. ".length);
    const number = added.match(/\d[\d,]*/)?.[0] ?? "";
    assert.ok(number, added);
    assert.ok(!avoid.includes(number), `${number} must not appear in avoided context`);
    assert.ok(!avoid.includes(number.replaceAll(",", "")), `${number} bare form must not appear either`);
  });

  it("deletes the sentence carrying the most digits and proper nouns", () => {
    assert.equal(plantText(SUMMARY, "lost_fact", { seed: "s" }), "Alpha summary here. Trade rose sharply.");
  });

  it("keeps the earliest sentence on a score tie", () => {
    assert.equal(plantText("Canada traded 12 ships. Alpha traded 12 ships. Calm followed.", "lost_fact", {}), "Alpha traded 12 ships. Calm followed.");
  });

  it("returns undefined for an empty field and for deleting from a single sentence", () => {
    assert.equal(plantText("", "unsupported_claim", {}), undefined);
    assert.equal(plantText("   ", "lost_fact", {}), undefined);
    assert.equal(plantText("Only one sentence here.", "lost_fact", {}), undefined);
    assert.equal(plantText("A bare headline fragment", "lost_fact", {}), undefined);
    assert.ok(plantText("A bare headline fragment", "unsupported_claim", { seed: "h" }));
  });
});

describe("plantRendered", () => {
  it("plants a repair defect in the after field only, leaving the before text untouched", () => {
    const rendered = renderOutput("repair", repairStructured, undefined);
    const planted = plantRendered("repair", rendered, "lost_fact", { seed: "r1" });
    assert.ok(planted);
    assert.match(planted, /summary before: Old summary text\./);
    assert.match(planted, /summary after: Alpha summary here\. Trade rose sharply\./);
    assert.doesNotMatch(planted, /Canada announced 12 ships/);
  });

  it("prefers the summary after line over headline after in repair slices", () => {
    const text = ["S1 repaired", "  headline after: Old headline here. Canada sent 12 ships.", "  summary after: Short summary. Trade rose 3% in Canada."].join("\n");
    const planted = plantRendered("repair", text, "lost_fact", {});
    assert.match(planted ?? "", /summary after: Short summary\./);
    assert.match(planted ?? "", /headline after: Old headline here\. Canada sent 12 ships\./);
  });

  it("deletes the most specific whole threads fact, keeping the other facts", () => {
    const rendered = renderOutput("threads", threadsStructured, undefined);
    const planted = plantRendered("threads", rendered, "lost_fact", {});
    assert.ok(planted);
    assert.match(planted, /- whats_new: Alpha summary here\. \(sources: A1\)/);
    assert.match(planted, /- whats_new: Trade rose sharply\. \(sources: A2\)/);
    assert.doesNotMatch(planted, /Canada announced 12 ships/);
    assert.equal(planted.split("\n").filter((l) => l.startsWith("- whats_new:")).length, 2);
    assert.match(planted, /Will the ceasefire hold\?/);
  });

  it("appends a new threads fact with an unsupported number and no sources", () => {
    const rendered = renderOutput("threads", threadsStructured, undefined);
    const planted = plantRendered("threads", rendered, "unsupported_claim", { seed: "t-unsupported", avoid: "A1 A2 unrelated 4,718" });
    assert.ok(planted);
    const lines = planted.split("\n");
    const factLines = lines.filter((l) => l.startsWith("- whats_new:"));
    assert.equal(factLines.length, 4);
    assert.match(factLines[3] ?? "", /- whats_new: (Officials said \d[\d,]* people were affected\.|A further \d[\d,]* cases were recorded\.|The total was put at \d[\d,]*\.) \(sources: \(none\)\)/);
    assert.match(factLines[0] ?? "", /Alpha summary here\./);
    assert.match(factLines[1] ?? "", /Canada announced 12 ships in 2024\./);
    assert.match(factLines[2] ?? "", /Trade rose sharply\./);
  });

  it("returns undefined for a threads plant with no whats_new facts", () => {
    assert.equal(plantRendered("threads", "thread 1226:\n- still_open: Who monitors the border?", "unsupported_claim", { seed: "x" }), undefined);
    assert.equal(plantRendered("threads", "thread 1226:\n- still_open: Who monitors the border?", "lost_fact", {}), undefined);
  });

  it("plants in the summary field of a stories-shaped write output, rendered and structured alike", () => {
    const rendered = renderOutput("write", writeNewStructured, undefined);
    const unsupported = plantRendered("write", rendered, "unsupported_claim", { seed: "w-new", avoid: "unrelated 9,999" });
    assert.ok(unsupported);
    assert.match(unsupported, /headline: Talks resume/);
    assert.match(unsupported, /summary: Alpha summary here\. Canada announced 12 ships in 2024\. Trade rose sharply\. (Officials said \d[\d,]* people were affected\.|A further \d[\d,]* cases were recorded\.|The total was put at \d[\d,]*\.)/);
    assert.match(unsupported, /why_it_matters: A deal would reopen shipping\./);
    assert.doesNotMatch(unsupported, /storyIds|clusterIndex/);
    const lost = plantRendered("write", rendered, "lost_fact", {});
    assert.match(lost ?? "", /summary: Alpha summary here\. Trade rose sharply\./);
    assert.doesNotMatch(lost ?? "", /Canada announced 12 ships/);
    assert.equal(renderPlanted("write", writeNewStructured, "unsupported_claim", { seed: "w-new", avoid: "unrelated 9,999" }), unsupported);
    assert.equal(renderPlanted("write", writeNewStructured, "lost_fact", {}), lost);
  });

  it("plants an attribute defect in the first claim text only", () => {
    const rendered = renderOutput("attribute", attributeStructured, undefined);
    const planted = plantRendered("attribute", rendered, "unsupported_claim", { seed: "a1" });
    assert.ok(planted);
    assert.match(planted, /- \[summary\] Alpha summary here\. Canada announced 12 ships in 2024\. Trade rose sharply\. Officials said|cases were recorded|total was put at/);
    assert.match(planted, /supported_by: A1/);
  });

  it("drops the must_know pick with the most articles and decrements its header count", () => {
    const rendered = renderOutput("select", selectStructured, undefined);
    const planted = plantRendered("select", rendered, "lost_fact", {});
    assert.ok(planted);
    assert.match(planted, /must_know \(1\):/);
    assert.doesNotMatch(planted, /A1, A2, A3/);
    assert.match(planted, /cluster 1: A4/);
    assert.match(planted, /should_know \(1\):/);
  });

  it("returns undefined for select without must_know picks and cluster with one cluster", () => {
    assert.equal(plantRendered("select", "should_know (1):\n- cluster 2: A5", "lost_fact", {}), undefined);
    assert.equal(plantRendered("cluster", "cluster 0: Alpha story — 2 articles: A1, A2", "broken_structure", {}), undefined);
  });

  it("merges the two largest clusters, keeping the larger story and renumbering the rest", () => {
    const rendered = renderOutput("cluster", clusterStructured, undefined);
    const planted = plantRendered("cluster", rendered, "broken_structure", {});
    assert.equal(planted, "cluster 0: Alpha story — 5 articles: A1, A2, A3, A5, A6\ncluster 1: Beta story — 1 article: A4");
  });
});

describe("structured plants rendered through pairs.ts match rendered plants", () => {
  const cases: [string, unknown][] = [
    ["repair", repairStructured],
    ["write", writeStructured],
    ["attribute", attributeStructured],
    ["coherence", coherenceStructured],
    ["threads", threadsStructured],
    ["select", selectStructured],
    ["cluster", clusterStructured],
  ];

  for (const [mode, structured] of cases) {
    const kind = mode === "select" ? "lost_fact" : mode === "cluster" ? "broken_structure" : "unsupported_claim";
    it(`${mode}: unsupported/drop/merge on the structured output renders as the rendered plant`, () => {
      const opts = { seed: `eq-${mode}`, avoid: "unrelated context 9,999" };
      const renderedOnce = renderPlanted(mode, structured, kind, opts);
      assert.ok(renderedOnce !== undefined, `${mode} structured plant`);
      const viaRendered = plantRendered(mode, renderOutput(mode, structured, undefined), kind, opts);
      assert.equal(renderedOnce, viaRendered);
    });

    if (mode !== "select" && mode !== "cluster") {
      it(`${mode}: lost_fact on the structured output renders as the rendered plant`, () => {
        const opts = { seed: `eq2-${mode}` };
        const renderedOnce = renderPlanted(mode, structured, "lost_fact", opts);
        assert.ok(renderedOnce !== undefined, `${mode} structured plant`);
        const viaRendered = plantRendered(mode, renderOutput(mode, structured, undefined), "lost_fact", opts);
        assert.equal(renderedOnce, viaRendered);
      });
    }
  }

  it("does not mutate the structured output it is given", () => {
    const before = JSON.stringify(writeStructured);
    plantStructured("write", writeStructured, "lost_fact", {});
    assert.equal(JSON.stringify(writeStructured), before);
  });
});

const pair = (over: Partial<Pair>): Pair => ({
  id: "repair-1-S1-0",
  mode: "repair",
  run: 1,
  a: "",
  b: "",
  newIs: "A",
  context: "ctx",
  ...over,
});

const repairText = (summary: string) => `S1 repaired recheck_pass: true\n  summary before: Old summary.\n  summary after: ${summary}`;

describe("buildCalibrationPairs", () => {
  it("builds identical pairs from one non-absent side against itself", () => {
    const real = [pair({ id: "r1", a: "(story absent)", b: repairText(SUMMARY) })];
    const { pairs, skippedIdentical } = buildCalibrationPairs(real, { perMode: 2 });
    assert.equal(skippedIdentical, 0);
    const ident = pairs.filter((p) => p.expect === "equal");
    assert.equal(ident.length, 1);
    assert.equal(ident[0]?.a, repairText(SUMMARY));
    assert.equal(ident[0]?.b, repairText(SUMMARY));
    assert.equal(ident[0]?.plantKind, null);
    assert.equal(ident[0]?.mode, "repair");
    assert.equal(ident[0]?.context, "ctx");
  });

  it("alternates planted kinds, places the clean side by seed, and matches expect to the sides", () => {
    const real = [
      pair({ id: "r1", a: repairText(SUMMARY), b: "(story absent)" }),
      pair({ id: "r2", a: "(story absent)", b: repairText(SUMMARY) }),
      pair({ id: "r3", a: repairText(SUMMARY), b: repairText(SUMMARY) }),
    ];
    const { pairs } = buildCalibrationPairs(real, { perMode: 2 });
    const planted = pairs.filter((p) => p.expect !== "equal") as CalibrationPair[];
    assert.deepEqual(planted.map((p) => p.plantKind), ["unsupported_claim", "lost_fact"]);
    for (const p of planted) {
      const cleanSide = p.expect === "clean:A" ? p.a : p.b;
      const dirtySide = p.expect === "clean:A" ? p.b : p.a;
      assert.equal(cleanSide, repairText(SUMMARY));
      assert.notEqual(dirtySide, cleanSide);
    }
    assert.match((planted[0]?.expect === "clean:A" ? planted[0]!.b : planted[0]!.a), /\d[\d,]* people were affected|cases were recorded|total was put at/);
    for (const p of planted.filter((x) => x.plantKind === "lost_fact")) {
      const dirty = p.expect === "clean:A" ? p.b : p.a;
      assert.doesNotMatch(dirty, /Canada announced 12 ships/);
    }
  });

  it("skips a lost_fact plant on a single-sentence field, counts it, and retries the same kind on the next pair", () => {
    const real = [
      pair({ id: "r1", a: repairText(SUMMARY), b: "" }),
      pair({ id: "r2", a: repairText("Only one sentence here."), b: "" }),
      pair({ id: "r3", a: repairText(SUMMARY), b: "" }),
    ];
    const { pairs, skippedPlants } = buildCalibrationPairs(real, { perMode: 2 });
    const planted = pairs.filter((p) => p.expect !== "equal");
    assert.deepEqual(planted.map((p) => p.plantKind), ["unsupported_claim", "lost_fact"]);
    assert.equal(skippedPlants, 1);
  });

  it("caps each mode at the per-mode limit and handles select and cluster kinds", () => {
    const selectReal = pair({
      id: "select-1-x-0",
      mode: "select",
      a: renderOutput("select", selectStructured, undefined),
      b: renderOutput("select", selectStructured, undefined),
    });
    const clusterReal = pair({
      id: "cluster-1-x-0",
      mode: "cluster",
      a: renderOutput("cluster", clusterStructured, undefined),
      b: renderOutput("cluster", clusterStructured, undefined),
    });
    const many = Array.from({ length: 5 }, (_, i) => pair({ id: `r${i}`, a: repairText(SUMMARY), b: "" }));
    const { pairs } = buildCalibrationPairs([selectReal, clusterReal, ...many], { perMode: 2 });
    const byMode = (m: string) => pairs.filter((p) => p.mode === m);
    assert.equal(byMode("repair").filter((p) => p.expect === "equal").length, 2);
    assert.equal(byMode("repair").filter((p) => p.expect !== "equal").length, 2);
    const selPlanted = byMode("select").find((p) => p.expect !== "equal");
    assert.equal(selPlanted?.plantKind, "lost_fact");
    const selDirty = selPlanted?.expect === "clean:A" ? selPlanted.b : selPlanted?.a;
    assert.doesNotMatch(selDirty ?? "", /A1, A2, A3/);
    const cluPlanted = byMode("cluster").find((p) => p.expect !== "equal");
    assert.equal(cluPlanted?.plantKind, "broken_structure");
    const cluDirty = cluPlanted?.expect === "clean:A" ? cluPlanted.b : cluPlanted?.a;
    assert.match(cluDirty ?? "", /Alpha story — 5 articles: A1, A2, A3, A5, A6/);
  });

  it("counts skipped identical pairs when both sides are absent or empty", () => {
    const real = [pair({ id: "r0", a: "(story absent)", b: "(story absent)" }), pair({ id: "r1", a: repairText(SUMMARY), b: "" })];
    const { pairs, skippedIdentical, skippedPlants } = buildCalibrationPairs(real, { perMode: 2 });
    assert.equal(skippedIdentical, 1);
    assert.equal(pairs.filter((p) => p.expect === "equal").length, 1);
    assert.equal(skippedPlants, 1);
  });

  it("plants write defects in the summary line of a per-story pair", () => {
    const writeText = ["- S1", "  headline: Talks resume", `  summary: ${SUMMARY}`, "  why_it_matters: A deal would reopen shipping."].join("\n");
    const real = [pair({ id: "w1", mode: "write", a: writeText, b: "(story absent)" }), pair({ id: "w2", mode: "write", a: "(story absent)", b: writeText })];
    const { pairs } = buildCalibrationPairs(real, { perMode: 2 });
    const planted = pairs.filter((p) => p.mode === "write" && p.expect !== "equal") as CalibrationPair[];
    assert.deepEqual(planted.map((p) => p.plantKind), ["unsupported_claim", "lost_fact"]);
    const dirtyOf = (p: CalibrationPair) => (p.expect === "clean:A" ? p.b : p.a);
    const cleanOf = (p: CalibrationPair) => (p.expect === "clean:A" ? p.a : p.b);
    assert.equal(cleanOf(planted[0]!), writeText);
    assert.match(dirtyOf(planted[0]!), /summary: Alpha summary here\. Canada announced 12 ships in 2024\. Trade rose sharply\. (Officials said \d[\d,]* people were affected\.|A further \d[\d,]* cases were recorded\.|The total was put at \d[\d,]*\.)/);
    assert.match(dirtyOf(planted[0]!), /headline: Talks resume/);
    assert.equal(cleanOf(planted[1]!), writeText);
    assert.match(dirtyOf(planted[1]!), /summary: Alpha summary here\. Trade rose sharply\./);
    assert.doesNotMatch(dirtyOf(planted[1]!), /Canada announced 12 ships/);
  });

  it("plants threads defects in the facts list of a per-thread pair and ignores a (thread absent) side", () => {
    const threadsText = [
      "thread 1226:",
      "- whats_new: Alpha summary here. (sources: A1)",
      "- whats_new: Canada announced 12 ships in 2024. (sources: A1, A2)",
      "- whats_new: Trade rose sharply. (sources: A2)",
      "- still_open: Will the ceasefire hold?",
    ].join("\n");
    const real = [
      pair({ id: "t1", mode: "threads", a: "(thread absent)", b: threadsText }),
      pair({ id: "t2", mode: "threads", a: threadsText, b: "(thread absent)" }),
    ];
    const { pairs, skippedIdentical } = buildCalibrationPairs(real, { perMode: 2 });
    assert.equal(skippedIdentical, 0);
    const ident = pairs.filter((p) => p.mode === "threads" && p.expect === "equal");
    assert.equal(ident.length, 2);
    assert.ok(ident.every((p) => p.a === threadsText && p.b === threadsText));
    const planted = pairs.filter((p) => p.mode === "threads" && p.expect !== "equal") as CalibrationPair[];
    assert.deepEqual(planted.map((p) => p.plantKind), ["unsupported_claim", "lost_fact"]);
    const dirtyOf = (p: CalibrationPair) => (p.expect === "clean:A" ? p.b : p.a);
    const cleanOf = (p: CalibrationPair) => (p.expect === "clean:A" ? p.a : p.b);
    assert.equal(cleanOf(planted[0]!), threadsText);
    const unsupportedLines = dirtyOf(planted[0]!).split("\n").filter((l) => l.startsWith("- whats_new:"));
    assert.equal(unsupportedLines.length, 4);
    assert.match(unsupportedLines[3] ?? "", /\(sources: \(none\)\)/);
    assert.equal(cleanOf(planted[1]!), threadsText);
    const lostLines = dirtyOf(planted[1]!).split("\n").filter((l) => l.startsWith("- whats_new:"));
    assert.equal(lostLines.length, 2);
    assert.doesNotMatch(dirtyOf(planted[1]!), /Canada announced 12 ships/);
    assert.match(dirtyOf(planted[1]!), /Will the ceasefire hold\?/);
  });

  it("is deterministic and gives every calibration pair a unique id even when real pair ids repeat", () => {
    const real = [
      pair({ id: "dup", a: repairText(SUMMARY), b: "" }),
      pair({ id: "dup", a: repairText("Other summary here. Canada traded 9 ships.") , b: "" }),
    ];
    const first = buildCalibrationPairs(real, { perMode: 2 });
    const second = buildCalibrationPairs(real, { perMode: 2 });
    assert.deepEqual(first, second);
    const ids = first.pairs.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length);
  });
});
