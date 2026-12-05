import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { corpusJsonFor } from "../store/test-db.ts";
import { groundFixture } from "./grounding.ts";

const HEADER = "article_id,source_id,title,published,summary";
const selections = {
  must_know: [
    {
      headline: "Talks resume",
      summary: "3,000 attended.",
      why_it_matters: "w",
      sources: [{ article_id: "A1" }],
    },
  ],
  should_know: [],
  preheader: "p",
};
const PAGE = '<article><h3>Talks resume</h3><p class="lede">3,000 attended.</p></article>';

function fixture(inputs: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "ground-"));
  mkdirSync(join(dir, "inputs"));
  writeFileSync(join(dir, "digest.html"), PAGE);
  writeFileSync(join(dir, "inputs", "selections.json"), JSON.stringify(selections));
  for (const [n, t] of Object.entries(inputs)) writeFileSync(join(dir, "inputs", n), t);
  return dir;
}

describe("groundFixture", () => {
  it("reads a dir with only corpus.json and a dir with only articles_N.csv to the same report", () => {
    const legacy = groundFixture(
      fixture({
        "articles_1.csv": `${HEADER}\nA1,bbc,Talks,2026-12-05,About 40 attended\n`,
      }),
    );
    const corpus = groundFixture(
      fixture({
        "corpus.json": corpusJsonFor({
          A1: {
            url: "https://x.test/a",
            source_id: "bbc",
            title: "Talks",
            published: "2026-12-05",
            summary: "About 40 attended",
          },
        }),
      }),
    );
    expect(legacy.unsupported.length).toBeGreaterThan(0);
    expect(corpus).toEqual(legacy);
  });
});
