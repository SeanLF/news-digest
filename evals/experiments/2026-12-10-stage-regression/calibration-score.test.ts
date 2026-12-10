import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CalibrationPair } from "./calibrate.ts";
import {
  collectCalibrationJudgements,
  summariseCalibration,
  trustedFor,
  type CalibrationModeStats,
} from "./calibration-score.ts";
import type { JudgeDefect, Side } from "./model.ts";

type Verdict = Side | "equal";

const calPair = (over: Partial<CalibrationPair>): CalibrationPair => ({
  id: "cal-1",
  mode: "repair",
  run: 1,
  a: "clean text",
  b: "other text",
  newIs: "A",
  context: "ctx",
  expect: "equal",
  plantKind: null,
  ...over,
});

const presented = (pairSide: Verdict, swapped: boolean): Verdict => {
  if (pairSide === "equal" || !swapped) return pairSide;
  return pairSide === "A" ? "B" : "A";
};

const row = (
  id: string,
  swapped: boolean,
  pairVerdict: Verdict,
  pairDefects: { side: Side; kind: JudgeDefect["kind"] }[] = [],
) => ({
  vars: { id, swapped },
  response: {
    output: JSON.stringify({
      verdict: presented(pairVerdict, swapped),
      defects: pairDefects.map((d) => ({ ...d, side: presented(d.side, swapped) })),
    }),
  },
});

const sixRows = (
  id: string,
  pairVerdicts: Verdict[],
  defectsOn?: (i: number) => { side: Side; kind: JudgeDefect["kind"] }[],
) =>
  pairVerdicts.map((v, i) => row(id, i >= 3, v, defectsOn?.(i) ?? []));

describe("collectCalibrationJudgements plus summariseCalibration", () => {
  it("scores identical-majority-equal, planted clean wins and defect naming through swapped rows", () => {
    const pairs = [
      calPair({ id: "ident1", expect: "equal", plantKind: null }),
      calPair({ id: "plant1", expect: "clean:A", plantKind: "unsupported_claim" }),
      calPair({ id: "plant2", expect: "clean:B", plantKind: "lost_fact" }),
    ];
    const rows = [
      ...sixRows("ident1", ["equal", "equal", "A", "equal", "B", "equal"]),
      ...sixRows("plant1", ["A", "A", "B", "A", "A", "A"], (i) =>
        i === 1 ? [{ side: "B", kind: "unsupported_claim" }] : i === 2 ? [{ side: "A", kind: "unsupported_claim" }] : [],
      ),
      ...sixRows("plant2", ["B", "B", "A", "B", "A", "equal"], (i) => (i === 0 ? [{ side: "A", kind: "lost_fact" }] : [])),
      { vars: { id: "ident1", swapped: false }, response: { output: "not json at all" } },
      { vars: { id: "unknown-pair", swapped: false }, response: { output: '{"verdict":"A","defects":[]}' } },
      { response: { output: '{"verdict":"A","defects":[]}' } },
    ];
    const collected = collectCalibrationJudgements(rows, pairs);
    assert.equal(collected.unparseable, 1);
    const stats = summariseCalibration(pairs, collected.outcomesById, collected.defectsById, collected.unparseableById);
    assert.equal(stats.length, 1);
    const s = stats[0]!;
    assert.equal(s.mode, "repair");
    assert.equal(s.identicalTotal, 1);
    assert.equal(s.identicalEqual, 1);
    assert.equal(s.identicalRate, 1);
    assert.equal(s.plantedTotal, 2);
    assert.equal(s.plantedCleanWins, 2);
    assert.equal(s.plantedRate, 1);
    assert.equal(s.defectNamed, 2);
    assert.equal(s.unparseable, 1);
    assert.equal(s.missing, 0);
    assert.equal(s.trusted, true);
    assert.equal(trustedFor(s), true);
  });

  it("counts a defect only when the planted kind is named on the planted side", () => {
    const pairs = [
      calPair({ id: "p1", expect: "clean:A", plantKind: "unsupported_claim" }),
      calPair({ id: "p2", expect: "clean:B", plantKind: "lost_fact" }),
      calPair({ id: "p3", expect: "clean:A", plantKind: "broken_structure" }),
    ];
    const rows = [
      ...sixRows("p1", ["A", "A", "A", "A", "A", "A"], (i) => (i === 0 ? [{ side: "B", kind: "lost_fact" }] : [])),
      ...sixRows("p2", ["B", "B", "B", "B", "B", "B"], (i) => (i === 0 ? [{ side: "B", kind: "lost_fact" }] : [])),
      ...sixRows("p3", ["A", "A", "A", "A", "A", "A"], (i) => (i === 0 ? [{ side: "B", kind: "broken_structure" }] : [])),
    ];
    const collected = collectCalibrationJudgements(rows, pairs);
    const s = summariseCalibration(pairs, collected.outcomesById, collected.defectsById, collected.unparseableById)[0]!;
    assert.equal(s.plantedCleanWins, 3);
    assert.equal(s.defectNamed, 1);
  });

  it("treats a tied majority as equal: not a clean win, but an identical pass", () => {
    const pairs = [
      calPair({ id: "ident1", expect: "equal", plantKind: null }),
      calPair({ id: "plant1", expect: "clean:A", plantKind: "lost_fact" }),
    ];
    const rows = [
      ...sixRows("ident1", ["A", "A", "A", "B", "B", "B"]),
      ...sixRows("plant1", ["A", "A", "A", "B", "B", "B"]),
    ];
    const collected = collectCalibrationJudgements(rows, pairs);
    const s = summariseCalibration(pairs, collected.outcomesById, collected.defectsById, collected.unparseableById)[0]!;
    assert.equal(s.identicalEqual, 1);
    assert.equal(s.plantedCleanWins, 0);
    assert.equal(s.trusted, false);
  });
});

describe("summariseCalibration thresholds", () => {
  const build = (identicalEqual: number, identicalTotal: number, plantedWins: number, plantedTotal: number) => {
    const pairs: CalibrationPair[] = [];
    const outcomes = new Map<string, ("new" | "prod" | "equal")[]>();
    const defects = new Map<string, JudgeDefect[]>();
    for (let i = 0; i < identicalTotal; i++) {
      const id = `ident-${i}`;
      pairs.push(calPair({ id, mode: "write", expect: "equal", plantKind: null }));
      outcomes.set(id, i < identicalEqual ? ["equal", "equal", "equal", "equal", "new", "prod"] : ["new", "new", "new", "new", "equal", "equal"]);
    }
    for (let i = 0; i < plantedTotal; i++) {
      const id = `plant-${i}`;
      pairs.push(calPair({ id, mode: "write", expect: "clean:A", plantKind: "unsupported_claim" }));
      outcomes.set(id, i < plantedWins ? ["new", "new", "new", "new", "prod", "equal"] : ["prod", "prod", "prod", "prod", "new", "equal"]);
      defects.set(id, [{ side: "B", kind: "unsupported_claim", detail: "named" }]);
    }
    return summariseCalibration(pairs, outcomes, defects, new Map())[0]!;
  };

  it("trusts a mode at exactly 90% planted clean wins and 80% identical equal", () => {
    const s = build(4, 5, 9, 10);
    assert.equal(s.identicalEqual, 4);
    assert.equal(s.plantedCleanWins, 9);
    assert.ok(Math.abs((s.plantedRate ?? -1) - 0.9) < 1e-9);
    assert.ok(Math.abs((s.identicalRate ?? -1) - 0.8) < 1e-9);
    assert.equal(s.trusted, true);
  });

  it("does not trust a mode below either threshold", () => {
    assert.equal(build(4, 5, 8, 10).trusted, false);
    assert.equal(build(3, 5, 10, 10).trusted, false);
    assert.equal(build(5, 5, 10, 10).trusted, true);
  });

  it("reports null rates and no trust when a mode has no evaluated pairs of a kind", () => {
    const pairs = [calPair({ id: "only-ident", mode: "cluster", expect: "equal", plantKind: null })];
    const s = summariseCalibration(pairs, new Map(), new Map(), new Map())[0]!;
    assert.equal(s.identicalRate, null);
    assert.equal(s.plantedRate, null);
    assert.equal(s.missing, 1);
    assert.equal(s.trusted, false);
  });

  it("separates modes and counts unparseable rows per mode", () => {
    const pairs = [
      calPair({ id: "a1", mode: "select", expect: "equal", plantKind: null }),
      calPair({ id: "b1", mode: "cluster", expect: "clean:B", plantKind: "broken_structure" }),
      calPair({ id: "b2", mode: "cluster", expect: "clean:A", plantKind: "broken_structure" }),
    ];
    const outcomes = new Map<string, ("new" | "prod" | "equal")[]>([
      ["a1", ["equal", "equal", "equal"]],
      ["b1", ["new", "new", "prod"]],
      ["b2", ["prod", "prod", "new"]],
    ]);
    const defects = new Map<string, JudgeDefect[]>([["b1", [{ side: "A", kind: "broken_structure", detail: "merged" }]]]);
    const stats = summariseCalibration(pairs, outcomes, defects, new Map([["b1", 2], ["a1", 1]]));
    assert.deepEqual(stats.map((s) => s.mode), ["cluster", "select"]);
    const cluster = stats[0] as CalibrationModeStats;
    assert.equal(cluster.plantedTotal, 2);
    assert.equal(cluster.plantedCleanWins, 1);
    assert.equal(cluster.defectNamed, 1);
    assert.equal(cluster.unparseable, 2);
    assert.equal(cluster.trusted, false);
    assert.equal(stats[1]?.unparseable, 1);
  });
});
