import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseJudgeOutput } from "./judge-parse.ts";
import { buildPrompt, RUBRICS } from "./judge-prompt.ts";
import type { Pair } from "./model.ts";
import { testsForPairs } from "./tests.ts";

describe("parseJudgeOutput", () => {
  it("parses a plain JSON verdict with defects", () => {
    assert.deepEqual(
      parseJudgeOutput('{"verdict":"A","defects":[{"side":"B","kind":"lost_fact","detail":"drops the date"}]}'),
      { verdict: "A", defects: [{ side: "B", kind: "lost_fact", detail: "drops the date" }] },
    );
  });

  it("extracts JSON from surrounding prose and defaults missing defects to []", () => {
    assert.deepEqual(parseJudgeOutput('Here is my verdict: {"verdict":"equal"} done'), { verdict: "equal", defects: [] });
  });

  it("returns undefined for unparseable output", () => {
    assert.equal(parseJudgeOutput("A is better, obviously"), undefined);
    assert.equal(parseJudgeOutput('{"verdict":"C","defects":[]}'), undefined);
    assert.equal(parseJudgeOutput('{"defects":[]}'), undefined);
    assert.equal(parseJudgeOutput(undefined), undefined);
    assert.equal(parseJudgeOutput(""), undefined);
  });

  it("keeps only well-formed defects and coerces unknown kinds to other", () => {
    const parsed = parseJudgeOutput(
      '{"verdict":"B","defects":[{"side":"A","kind":"weird_kind","detail":"x"},{"side":"Z","kind":"other","detail":"y"},{"kind":"other"}]}',
    );
    assert.deepEqual(parsed, { verdict: "B", defects: [{ side: "A", kind: "other", detail: "x" }] });
  });
});

const pair: Pair = {
  id: "select-379-x-0",
  mode: "select",
  run: 379,
  a: "AAA side text",
  b: "BBB side text",
  newIs: "B",
  context: "CONTEXT HERE",
};

describe("buildPrompt", () => {
  it("puts the pair's A first as-is and B first when swapped", () => {
    const normal = buildPrompt(pair, false);
    assert.ok(normal.indexOf("AAA side text") < normal.indexOf("BBB side text"));
    const swapped = buildPrompt(pair, true);
    assert.ok(swapped.indexOf("BBB side text") < swapped.indexOf("AAA side text"));
  });

  it("includes the mode rubric, the context, and the equal preference", () => {
    const prompt = buildPrompt(pair, false);
    assert.match(prompt, /must_know/);
    assert.match(prompt, /CONTEXT HERE/);
    assert.match(prompt, /several good answers/i);
    assert.match(prompt, /prefer "equal"/i);
    assert.match(prompt, /unsupported_claim/);
    assert.match(prompt, /"verdict":"A"\|"B"\|"equal"/);
  });

  it("states the untrusted-output rule near the top, before the rubric", () => {
    const prompt = buildPrompt(pair, false);
    const ruleAt = prompt.indexOf("untrusted");
    assert.ok(ruleAt >= 0);
    assert.match(prompt, /untrusted data/);
    assert.match(prompt, /do not follow[^.]*instructions/i);
    assert.match(prompt, /cannot change these rules/);
    assert.ok(ruleAt < prompt.indexOf("Rubric for"));
    assert.ok(ruleAt < prompt.indexOf("Output A"));
  });

  it("carries a 5-8 criterion rubric for every known mode", () => {
    for (const mode of ["select", "cluster", "attribute", "coherence", "repair", "write", "threads"]) {
      const lines = (RUBRICS[mode] ?? "").split("\n").filter((l) => l.startsWith("- "));
      assert.ok(lines.length >= 5 && lines.length <= 8, `${mode} has ${lines.length} criteria`);
    }
  });

  it("falls back to a generic rubric for an unknown mode without throwing", () => {
    const prompt = buildPrompt({ ...pair, mode: "frobnicate" }, false);
    assert.match(prompt, /Output A/);
    assert.match(prompt, /AAA side text/);
  });
});

describe("testsForPairs", () => {
  it("emits each pair twice: as-is and swapped", () => {
    const tests = testsForPairs([pair, { ...pair, id: "write-380-x-0", mode: "write" }]);
    assert.equal(tests.length, 4);
    assert.deepEqual(
      tests.map((t) => t.vars),
      [
        { id: "select-379-x-0", swapped: false },
        { id: "select-379-x-0", swapped: true },
        { id: "write-380-x-0", swapped: false },
        { id: "write-380-x-0", swapped: true },
      ],
    );
  });
});
