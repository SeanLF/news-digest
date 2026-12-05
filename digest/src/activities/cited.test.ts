import { describe, expect, it } from "vitest";
import { inlineCorpus } from "../cli/run-stage.ts";
import type { StoryPlan } from "../contracts/plan.ts";
import type { Selected } from "../contracts/selected.ts";
import { writeFiles } from "../render/model/write.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { corpusJsonFor, migratedDb } from "../store/test-db.ts";
import { citedCorpus, citedFiles, draftIds } from "./cited.ts";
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
  it("shows the model only { text } for an entry that carries page facts", () => {
    const withMeta: [string, string][] = [
      ...files.slice(0, 2),
      [
        "article_fulltext.json",
        JSON.stringify({ A1: { text: "one text", by: "Ada", free: false }, A2: { text: "x" } }),
      ],
    ];
    const out = Object.fromEntries(citedFiles(withMeta, draftIds(draft)));
    expect(JSON.parse(out["article_fulltext.json"]!)).toEqual({ A1: { text: "one text" } });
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
  it("a corpus.json in the files gives the same cited view as the stored CSVs, and the inline corpus never carries the corpus itself", () => {
    const corpus = corpusJsonFor({
      A1: {
        url: "https://example.org/1",
        source_id: "bbc",
        title: "One",
        published: "2026-12-05",
        summary: "a, quoted",
      },
      A9: { url: "https://example.org/9", source_id: "bbc", title: "Nine", published: "2026-12-05", summary: "n" },
    });
    const viaCorpus: [string, string][] = [["corpus.json", corpus], files[2]!];
    expect(Object.fromEntries(citedFiles(viaCorpus, draftIds(draft)))).toEqual(
      Object.fromEntries(citedFiles(files, draftIds(draft))),
    );
    const dir = mkdtempSync(join(tmpdir(), "cited-"));
    writeFileSync(join(dir, "corpus.json"), corpus);
    expect(inlineCorpus(dir)).toContain("## articles_1.csv");
    expect(inlineCorpus(dir)).not.toContain("example.org");
    writeFileSync(join(dir, "draft_selections.json"), JSON.stringify(draft));
    expect(inlineCorpus(dir)).toContain("A9,bbc,Nine");
    expect(inlineCorpus(dir)).not.toContain("example.org");
  });
  it("citedCorpus shows the model only { text } for an entry that carries page facts", async () => {
    const store = new ArtifactStore(await migratedDb([{ id: 1, runAt: "2026-12-05 10:25:00" }]));
    await store.put(1, "articles_1.csv", `${HEADER}\nA1,bbc,One,2026-12-05,n\n`);
    await store.put(1, "article_index.json", JSON.stringify({ A1: { url: "https://example.org/1" } }));
    await store.put(
      1,
      "article_fulltext.json",
      JSON.stringify({ A1: { text: "one text", by: "Ada", genre: "Opinion", publisher: "P", free: true } }),
    );
    const out = Object.fromEntries(await citedCorpus(store, 1, new Set(["A1"])));
    expect(JSON.parse(out["article_fulltext.json"]!)).toEqual({ A1: { text: "one text" } });
  });
  it("writeFiles shows the model only { text } for a kept entry that carries page facts", () => {
    const plan: StoryPlan = { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1"] };
    const selected = { must_know: [{ cluster_index: 0, article_ids: ["A1"] }], should_know: [] } as unknown as Selected;
    const out = Object.fromEntries(
      writeFiles({
        selected,
        plan,
        header: HEADER.split(","),
        rows: [{ article_id: "A1", source_id: "bbc", title: "One", published: "", summary: "" }],
        fulltext: { A1: { text: "one text", by: "Ada", free: false }, A2: { text: "x" } },
        shared: new Map(),
      }),
    );
    expect(JSON.parse(out["article_fulltext.json"]!)).toEqual({ A1: { text: "one text" } });
  });
});
