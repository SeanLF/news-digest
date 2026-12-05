import { describe, expect, it } from "vitest";
import { inlineCorpus } from "../cli/run-stage.js";
import { citedFiles, draftIds } from "./cited.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HEADER = "article_id,source_id,title,published,summary";
const files: [string, string][] = [
  ["articles_10.csv", `${HEADER}\nA9,bbc,Nine,2026-12-05,n\n`],
  ["articles_2.csv", `${HEADER}\nA1,bbc,One,2026-12-05,"a, quoted"\nA2,bbc,Two,2026-12-05,t\n`],
  ["article_fulltext.json", JSON.stringify({ A1: "one text", A2: "two text" })],
];
const draft = {
  must_know: [{ sources: [{ article_id: "A9" }] }],
  should_know: [{ sources: [{ article_id: "A1" }] }],
};

describe("cited articles", () => {
  it("keeps only the cited rows, in file-number order, in one CSV, and the cited full text", () => {
    const out = Object.fromEntries(citedFiles(files, draftIds(draft)));
    expect(out["articles_1.csv"]).toBe(`${HEADER}\nA1,bbc,One,2026-12-05,"a, quoted"\nA9,bbc,Nine,2026-12-05,n\n`);
    expect(JSON.parse(out["article_fulltext.json"]!)).toEqual({ A1: "one text" });
  });
  it("the stage-runner CLI's inline corpus is the same cited view, so a local run checks what production does", () => {
    const dir = mkdtempSync(join(tmpdir(), "cited-"));
    for (const [n, t] of files) writeFileSync(join(dir, n), t);
    writeFileSync(join(dir, "draft_selections.json"), JSON.stringify(draft));
    const corpus = inlineCorpus(dir);
    expect(corpus).toContain("A9,bbc,Nine");
    expect(corpus).not.toContain("A2,bbc,Two");
    expect(corpus).not.toContain("two text");
  });
});
