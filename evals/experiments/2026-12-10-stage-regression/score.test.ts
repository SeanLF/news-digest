import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Pair } from "./model.ts";
import {
  defectSideInPair,
  isTie,
  majorityOutcome,
  outcomeFor,
  selectForOpus,
  summariseModes,
  type PairJudgement,
} from "./score.ts";

const pair = (over: Partial<Pair>): Pair => ({
  id: "select-379-x-0",
  mode: "select",
  run: 379,
  a: "new text",
  b: "prod text",
  newIs: "A",
  context: "ctx",
  ...over,
});

describe("outcomeFor", () => {
  it("maps every verdict x newIs x swapped combination back to new/prod", () => {
    const cases: ["A" | "B" | "equal", "A" | "B", boolean, string][] = [
      ["A", "A", false, "new"],
      ["B", "A", false, "prod"],
      ["equal", "A", false, "equal"],
      ["A", "A", true, "prod"],
      ["B", "A", true, "new"],
      ["equal", "A", true, "equal"],
      ["A", "B", false, "prod"],
      ["B", "B", false, "new"],
      ["equal", "B", false, "equal"],
      ["A", "B", true, "new"],
      ["B", "B", true, "prod"],
      ["equal", "B", true, "equal"],
    ];
    for (const [verdict, newIs, swapped, expected] of cases) {
      assert.equal(outcomeFor(verdict, newIs, swapped), expected, `${verdict}/${newIs}/${swapped}`);
    }
  });
});

describe("defectSideInPair", () => {
  it("translates a presented side to the pair's own A/B orientation", () => {
    assert.equal(defectSideInPair("A", false), "A");
    assert.equal(defectSideInPair("B", false), "B");
    assert.equal(defectSideInPair("A", true), "B");
    assert.equal(defectSideInPair("B", true), "A");
  });
});

describe("majorityOutcome", () => {
  it("returns the majority outcome", () => {
    assert.equal(majorityOutcome(["new", "new", "prod", "equal", "new", "prod"]), "new");
    assert.equal(majorityOutcome(["prod", "prod", "prod", "new"]), "prod");
    assert.equal(majorityOutcome(["equal", "equal", "new"]), "equal");
  });

  it("returns equal (and isTie) when no outcome has a plurality", () => {
    assert.equal(majorityOutcome(["new", "prod", "equal"]), "equal");
    assert.equal(majorityOutcome(["new", "new", "prod", "prod", "equal", "equal"]), "equal");
    assert.equal(isTie(["new", "new", "prod", "prod", "equal", "equal"]), true);
    assert.equal(isTie(["new", "new", "prod"]), false);
  });

  it("returns undefined with no judgements", () => {
    assert.equal(majorityOutcome([]), undefined);
  });
});

describe("selectForOpus", () => {
  it("lists prod-winning pairs with a defect named on the new side, defects normalised to pair sides", () => {
    const p1 = pair({ id: "p1", newIs: "A" });
    const p2 = pair({ id: "p2", newIs: "B", mode: "write", run: 380 });
    const p3 = pair({ id: "p3", newIs: "A", mode: "repair", run: 381 });
    const judgements = new Map<string, PairJudgement>([
      [
        "p1",
        {
          outcome: "prod",
          defects: [
            { side: "A", kind: "unsupported_claim", detail: "invents a death toll" },
            { side: "A", kind: "unsupported_claim", detail: "invents a death toll" },
            { side: "B", kind: "lost_fact", detail: "prod-side quibble" },
          ],
        },
      ],
      [
        "p2",
        {
          outcome: "prod",
          defects: [{ side: "A", kind: "lost_fact", detail: "only the prod side (A here) is at fault" }],
        },
      ],
      [
        "p3",
        {
          outcome: "new",
          defects: [{ side: "A", kind: "other", detail: "new wins anyway" }],
        },
      ],
    ]);
    const out = selectForOpus([p1, p2, p3], judgements);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0], {
      id: "p1",
      mode: "select",
      run: 379,
      a: "new text",
      b: "prod text",
      newIs: "A",
      context: "ctx",
      defects: [{ side: "A", kind: "unsupported_claim", detail: "invents a death toll" }],
    });
  });

  it("treats a defect on pair side B as the new side when newIs is B", () => {
    const p = pair({ id: "p1", newIs: "B" });
    const judgements = new Map<string, PairJudgement>([
      ["p1", { outcome: "prod", defects: [{ side: "B", kind: "wrong_story", detail: "wrong event" }] }],
    ]);
    const out = selectForOpus([p], judgements);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0]?.defects, [{ side: "B", kind: "wrong_story", detail: "wrong event" }]);
  });
});

describe("summariseModes", () => {
  it("counts pairs, outcomes, ties, runs and unparseable per mode with the new-or-equal rate", () => {
    const pairs = [
      pair({ id: "s1", mode: "select" }),
      pair({ id: "s2", mode: "select" }),
      pair({ id: "s3", mode: "select" }),
      pair({ id: "w1", mode: "write" }),
      pair({ id: "w2", mode: "write", run: 380 }),
    ];
    const judgements = new Map<string, PairJudgement>([
      ["s1", { outcome: "new", defects: [] }],
      ["s2", { outcome: "prod", defects: [] }],
      ["s3", { outcome: "equal", defects: [] }],
      ["w1", { outcome: "new", defects: [] }],
    ]);
    const stats = summariseModes(pairs, judgements, new Map([["w1", 1], ["s1", 2]]));
    const select = stats.find((s) => s.mode === "select");
    const write = stats.find((s) => s.mode === "write");
    assert.deepEqual(
      select && [select.pairs, select.newWins, select.prodWins, select.equal, select.unparseable],
      [3, 1, 1, 1, 2],
    );
    assert.ok(Math.abs((select?.newOrEqualRate ?? -1) - 2 / 3) < 1e-9);
    assert.deepEqual(write && [write.pairs, write.newWins, write.prodWins, write.equal, write.unparseable], [1, 1, 0, 0, 1]);
    assert.equal(select?.runs, 1);
    assert.equal(write?.runs, 1);
  });
});
