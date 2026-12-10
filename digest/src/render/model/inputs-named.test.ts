import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { citedFiles, FULLTEXT } from "../../activities/cited.ts";
import { buildExtractPrompt } from "../../activities/cluster.ts";
import { ARTICLE_HEADER, type Article } from "../../contracts/article.ts";
import { parseArticleId } from "../../contracts/ids.ts";
import type { RepairRequest } from "../../contracts/repair.ts";
import type { Selected } from "../../contracts/selected.ts";
import { linkPrompt } from "../../threads/link.ts";
import { auditPrompt, synthesisPrompt, type Art } from "../../threads/synthesis.ts";
import { articleFiles } from "./articles.ts";
import { coherenceFiles } from "./coherence.ts";
import { repairFiles } from "./repair.ts";
import { SELECT_OPTIONAL, SELECT_REQUIRED, selectFiles } from "./select.ts";
import { WRITE_SHARED, writeFiles } from "./write.ts";

const AGENTS = new URL("../../../agents/", import.meta.url).pathname;
const promptOf = (stage: string): string => readFileSync(join(AGENTS, `${stage}.md`), "utf8");
const named = (prompt: string, name: string): boolean =>
  new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\d+/g, "[^/\\s]+")}`).test(prompt);
const expectFilesNamed = (stage: string, names: readonly string[]): void => {
  const prompt = promptOf(stage);
  for (const name of names) expect(named(prompt, name), `${stage}.md does not name ${name}`).toBe(true);
};
const expectHeadersNamed = (stage: string, text: string): void => {
  const prompt = promptOf(stage).toLowerCase();
  for (const match of text.matchAll(/^[A-Z][A-Z ()]+:/gm))
    for (const word of match[0].slice(0, -1).replace(/[()]/g, "").split(" "))
      expect(prompt, `${stage}.md does not name header word ${word} in ${match[0]}`).toContain(word.toLowerCase());
};
const article: Article = {
  id: parseArticleId("A1"),
  sourceId: "bbc",
  ninjs: {
    uri: "urn:digest:A1",
    altIds: [{ role: "digest-article-id", value: "A1" }],
    headlines: [{ role: "main", value: "One" }],
    descriptions: [{ role: "summary", value: "Summary one" }],
    firstCreated: "2026-01-01",
  },
};
const cited = citedFiles(
  [...articleFiles([article]), [FULLTEXT, JSON.stringify({ A1: { text: "full text" } })]],
  new Set(["A1"]),
);
const arts = new Map<string, Art>([["A1", { title: "One", summary: "Summary one", body: "Full text" }]]);

describe("every file a stage can send and every thread header word is named in its prompt (digits in a file name match any non-slash run, so articles_*.csv names articles_1.csv)", () => {
  it("write: every file writeFiles can send, with full text, shared files and a budget for another story, is named in write.md", () => {
    const selected: Selected = { must_know: [{ cluster_index: 0, article_ids: ["A1"] }], should_know: [] };
    const files = writeFiles({
      selected,
      plan: { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1"], clusterIndex: 0 },
      header: [...ARTICLE_HEADER],
      rows: [{ article_id: "A1", source_id: "bbc", title: "One", published: "2026-01-01", summary: "Summary one" }],
      fulltext: { A1: { text: "full text" } },
      shared: new Map(WRITE_SHARED.map((name): [string, string] => [name, "shared text"])),
      budget: [{ index: 1, tier: "should_know", story: "Another story" }],
    });
    expectFilesNamed(
      "write",
      files.map(([name]) => name),
    );
  });
  it("select: every file from SELECT_REQUIRED and SELECT_OPTIONAL plus articleFiles CSVs, through selectFiles, is named in select.md", () => {
    const stored = new Map<string, string>(
      [...SELECT_REQUIRED, ...SELECT_OPTIONAL].map((name): [string, string] => [name, "stored text"]),
    );
    for (const [name, csv] of articleFiles([article])) stored.set(name, csv);
    expectFilesNamed(
      "select",
      selectFiles(stored).map(([name]) => name),
    );
  });
  it("repair: every file repairFiles can send over the citedFiles corpus is named in repair.md", () => {
    const requests: RepairRequest[] = [
      {
        story_id: "S1",
        article_ids: ["A1"],
        failed_fields: ["headline"],
        reason: "unsupported",
        failure_kinds: { headline: "unsupported" },
        fields: { headline: "H", summary: "S", why_it_matters: "W" },
      },
    ];
    expectFilesNamed(
      "repair",
      repairFiles(requests, cited).map(([name]) => name),
    );
  });
  it("coherence: every file coherenceFiles can send over the citedFiles corpus is named in coherence.md", () => {
    expectFilesNamed(
      "coherence",
      coherenceFiles("{}", cited).map(([name]) => name),
    );
  });
  it("thread-link: every header word from linkPrompt lines matching /^[A-Z][A-Z ()]+:/ appears in thread-link.md, case-insensitively with parentheses ignored", () => {
    expectHeadersNamed(
      "thread-link",
      linkPrompt([{ thread_id: 7, label: "Story arc", recent_labels: ["Story arc"] }], ["Today story"]),
    );
  });
  it("thread-synthesis: every header word from synthesisPrompt lines matching /^[A-Z][A-Z ()]+:/ appears in thread-synthesis.md, case-insensitively with parentheses ignored", () => {
    expectHeadersNamed("thread-synthesis", synthesisPrompt(["An update"], ["A question"], ["A1"], arts));
  });
  it("thread-audit: every header word from auditPrompt lines matching /^[A-Z][A-Z ()]+:/ appears in thread-audit.md, case-insensitively with parentheses ignored", () => {
    expectHeadersNamed("thread-audit", auditPrompt([{ fact: "A fact", sources: ["A1"] }], arts));
  });
  it("skips attribute, preheader, recap and weekly-recap, whose activities build plain messages inline with no files, and cluster-extract, whose exported prompt builder emits no file name and no /^[A-Z][A-Z ()]+:/ header", () => {
    const text = buildExtractPrompt(
      ["A1"],
      new Map([["A1", { article_id: "A1", title: "One", summary: "Summary one", source_id: "bbc" }]]),
    );
    expect(text.match(/^[A-Z][A-Z ()]+:/gm)).toBeNull();
    expect(text).not.toMatch(/\.(csv|json|txt)\b/);
  });
});
